import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '@zeal/database-clinical';
import { RequestContext } from '@zeal/shared-utils';
import { assertAdministrationComplete, assertPreparationComplete, orderedDrugs } from './administration-rules';
import { deriveLegacyColumns, normalizeProtocolRow, parsePhases } from './protocol-phases';
import {
  ChemoOrderRuleError,
  ChemoOrderSnapshot,
  assertCanApprove,
  assertCanCancel,
  assertCanEdit,
  assertCanHold,
  assertCanResume,
  assertCanStart,
  assertCanSubmit,
  assertCanVerify,
  resolveInitialStatus,
} from './chemo-order-rules';
import {
  DEFAULT_MIN_GAP_HOURS,
  doseMismatch,
  doseTolerance,
  isIsoDate,
  isTreatmentDate,
  parsePattern,
  planFractions,
  plannedEndDate,
  sessionsPerDay,
  shiftDate,
  techniqueFits,
  treatmentDates,
  type SchedulePattern,
} from './fraction-schedule';
import { OncologySettingsService } from './oncology-settings';
import { ilikeAny, likePattern, PATIENT_SEARCH_COLUMNS } from './pagination';
import {
  CandidateEvidence,
  CandidateSourceType,
  classifyImaging,
  classifyPathology,
  groupByPatient,
  isCancerIcdCode,
  isCandidateSourceType,
} from './registry-candidates';
import { buildUpdate, type UpdateColumn } from './sql-update';
import { checkStaging, tnmLabel } from './staging-rules';
import {
  OncologyRuleError,
  TUMOR_BOARD_STATUSES,
  assertDecisionComplete,
  checkCarePlanTransition,
  requireReason,
  statusChange,
} from './status-rules';
import {
  applyDoseAdjustments,
  buildOrderItems,
  doseAdjustmentsFor,
  locateCycle,
  parseDoseAdjustments,
  resolveBsa,
  snapshotOf,
  treatmentDaysOfCycle,
  undosedItems,
  type PatientMeasures,
  type ProtocolSnapshot,
  type TreatmentItem,
} from './treatment-schedule';

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const isoDay = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

/** An order from a treatment schedule can move forward only while its schedule is active. */
const PLAN_ACTIVE_SQL = `NOT EXISTS (
  SELECT 1 FROM plugin_oncology.treatment_plans tp
  WHERE tp.id = chemo_orders.treatment_plan_id AND tp.status <> 'active')`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Matches PatientDisplayDto from @zeal/contracts — defined locally because the plugin
// directory is outside backend/node_modules and cannot resolve @zeal/contracts at runtime.
interface PatientDisplayDto {
  patientId: string;
  mrn: string;
  firstName: string;
  lastName: string;
  displayName: string;
  age: number;
  dateOfBirth: string;
  gender: string;
  phoneNumber?: string;
  email?: string;
  nationalId?: string;
  nationalIdType?: string;
  nationality?: string;
  preferredLanguage?: string;
}

@Injectable()
export class OncologyService {
  private readonly logger = new Logger(OncologyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: OncologySettingsService,
  ) {}

  private getTenantId(): string {
    const store = RequestContext.getStore();
    if (!store?.tenantId) throw new Error('Tenant context not available');
    return store.tenantId;
  }

  private getCurrentUserId(): string | null {
    const id = RequestContext.getUserId();
    return id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
  }

  /** Runs a rule guard, surfacing rule violations as 400s. */
  private rule<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof ChemoOrderRuleError || err instanceof OncologyRuleError) throw new BadRequestException(err.message);
      throw err;
    }
  }

  /** Loads the columns the chemo-order rule guards need. */
  private async getOrderSnapshot(id: string, tenantId: string): Promise<ChemoOrderSnapshot & { id: string }> {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, status, ordering_provider, approved_by, verified_by, second_verified_by, pre_chemo_checklist
       FROM plugin_oncology.chemo_orders WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Chemo order '${id}' not found`);
    return rows[0];
  }

  private calculateAge(dateOfBirth: Date | string): number {
    const today = new Date();
    const birth = new Date(dateOfBirth);
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
    return age;
  }

  /** Keeps a treatment-schedule day in step with its chemo order (no-op for unscheduled orders). */
  private async syncTreatmentDay(orderId: string, orderOutcome: 'ordered' | 'given' | 'held' | 'cancelled') {
    // A cancelled order frees the day so it can be ordered again
    await this.prisma.$executeRawUnsafe(
      orderOutcome === 'cancelled'
        ? `UPDATE plugin_oncology.treatment_days SET status = 'planned', chemo_order_id = NULL, updated_at = NOW() WHERE chemo_order_id = $1::uuid`
        : `UPDATE plugin_oncology.treatment_days SET status = $2, updated_at = NOW() WHERE chemo_order_id = $1::uuid`,
      ...(orderOutcome === 'cancelled' ? [orderId] : [orderId, orderOutcome]),
    );
  }

  buildPatientDisplay(row: Record<string, any>): PatientDisplayDto | null {
    if (!row.patient_mrn) return null;
    return {
      patientId: row.patient_id,
      mrn: row.patient_mrn,
      firstName: row.patient_first_name,
      lastName: row.patient_last_name,
      displayName: row.patient_display_name || `${row.patient_first_name} ${row.patient_last_name}`,
      age: row.patient_date_of_birth ? this.calculateAge(row.patient_date_of_birth) : 0,
      dateOfBirth: row.patient_date_of_birth
        ? new Date(row.patient_date_of_birth).toISOString().substring(0, 10)
        : '',
      gender: row.patient_gender,
      phoneNumber: row.patient_phone_number || undefined,
      email: row.patient_email || undefined,
      nationalId: row.patient_national_id || undefined,
      nationalIdType: row.patient_national_id_type || undefined,
      nationality: row.patient_nationality || undefined,
      preferredLanguage: row.patient_preferred_language || undefined,
    };
  }

  private async logTimelineEvent(event: {
    patientId: string;
    cancerDiagnosisId?: string | null;
    eventType: string;
    eventDate: Date | string;
    title: string;
    description?: string;
    sourceEntity?: string;
    sourceId?: string;
    metadata?: Record<string, unknown>;
    severity?: 'milestone' | 'info' | 'warning' | 'adverse';
  }): Promise<void> {
    try {
      const tenantId = this.getTenantId();
      const userId = this.getCurrentUserId();
      await this.prisma.$queryRawUnsafe(
        `INSERT INTO plugin_oncology.cancer_timeline_events
          (id, tenant_id, patient_id, cancer_diagnosis_id, event_type, event_date,
           title, description, source_entity, source_id, metadata, severity, created_by, created_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4, $5::timestamptz,
                 $6, $7, $8, $9::uuid, $10::jsonb, $11, $12::uuid, NOW())`,
        tenantId,
        event.patientId,
        event.cancerDiagnosisId ?? null,
        event.eventType,
        event.eventDate instanceof Date ? event.eventDate.toISOString() : event.eventDate,
        event.title,
        event.description ?? null,
        event.sourceEntity ?? null,
        event.sourceId ?? null,
        JSON.stringify(event.metadata ?? {}),
        event.severity ?? 'info',
        userId,
      );
    } catch (err) {
      // Timeline logging is non-blocking — do not fail the primary operation, but leave a trace
      this.logger.error(`Timeline event '${event.eventType}' for ${event.sourceEntity ?? 'manual'} ${event.sourceId ?? ''} was not recorded: ${(err as Error).message}`);
    }
  }

  /**
   * Brings a record's timeline event up to date after the record was edited. The
   * earlier version is kept in metadata.history, so the change stays visible.
   * Nothing is written when the event already says the same.
   */
  private async amendTimelineEvent(event: {
    sourceId: string; eventType: string; title: string; eventDate?: Date | string | undefined; metadata: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.prisma.$executeRawUnsafe(
        `UPDATE plugin_oncology.cancer_timeline_events SET
           title = $4,
           event_date = COALESCE($5::timestamptz, event_date),
           metadata = metadata || $6::jsonb || jsonb_build_object(
             'amended', true,
             'history', COALESCE(metadata->'history', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
               'title', title, 'eventDate', event_date, 'replacedAt', NOW(), 'replacedBy', $7::text)))
         WHERE id = (
           SELECT id FROM plugin_oncology.cancer_timeline_events
           WHERE tenant_id = $1::uuid AND source_id = $2::uuid AND event_type = $3
           ORDER BY created_at DESC LIMIT 1)
           AND (title <> $4 OR event_date <> COALESCE($5::timestamptz, event_date) OR NOT (metadata @> $6::jsonb))`,
        this.getTenantId(), event.sourceId, event.eventType, event.title,
        event.eventDate instanceof Date ? event.eventDate.toISOString() : event.eventDate ?? null,
        JSON.stringify(event.metadata), this.getCurrentUserId(),
      );
    } catch (err) {
      this.logger.error(`Timeline event '${event.eventType}' for ${event.sourceId} was not amended: ${(err as Error).message}`);
    }
  }

  /** Updates only the fields sent (null clears a field) and returns the row. */
  private async updateRow(
    table: string, id: string, data: Record<string, unknown>, columns: Record<string, UpdateColumn>,
    extra: { set?: string[]; params?: unknown[]; where?: string } = {},
  ): Promise<Record<string, any> | undefined> {
    const params: unknown[] = [id, this.getTenantId(), ...(extra.params ?? [])];
    const sets = [...(extra.set ?? []), ...this.rule(() => buildUpdate(data, columns, params))];
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.${table} SET ${[...sets, 'updated_at = NOW()'].join(', ')}
       WHERE id = $1::uuid AND tenant_id = $2::uuid ${extra.where ? `AND ${extra.where}` : ''} RETURNING *`,
      ...params,
    );
    return rows[0];
  }

  // ============================================
  // Cancer Diagnosis
  // ============================================

  async listCancerDiagnoses(
    filters: { patientId?: string | undefined; clinicalStatus?: string | undefined; cancerType?: string | undefined } = {},
    page = 1,
    limit = 20,
  ) {
    const tenantId = this.getTenantId();
    let baseFilter = `WHERE cd.tenant_id = $1::uuid`;
    const params: unknown[] = [tenantId];
    let paramIdx = 2;

    if (filters.patientId) {
      baseFilter += ` AND cd.patient_id = $${paramIdx++}::uuid`;
      params.push(filters.patientId);
    }
    if (filters.clinicalStatus) {
      baseFilter += ` AND cd.clinical_status = $${paramIdx++}`;
      params.push(filters.clinicalStatus);
    }
    if (filters.cancerType) {
      baseFilter += ` AND cd.cancer_type ILIKE $${paramIdx++}`;
      params.push(`%${filters.cancerType}%`);
    }

    const countQuery = `SELECT COUNT(*) as count FROM plugin_oncology.cancer_diagnoses cd ${baseFilter}`;

    const dataQuery = `
      SELECT cd.*,
        p.mrn as patient_mrn, p.first_name as patient_first_name,
        p.last_name as patient_last_name, p.display_name as patient_display_name,
        p.gender as patient_gender, p.date_of_birth as patient_date_of_birth,
        p.phone_number as patient_phone_number, p.email as patient_email,
        p.national_id as patient_national_id, p.national_id_type as patient_national_id_type,
        p.nationality as patient_nationality, p.preferred_language as patient_preferred_language
      FROM plugin_oncology.cancer_diagnoses cd
      LEFT JOIN public.patients p ON p.id = cd.patient_id
      ${baseFilter}
      ORDER BY cd.diagnosis_date DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
    params.push(limit, (page - 1) * limit);

    const [rows, total] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(dataQuery, ...params),
      this.prisma.$queryRawUnsafe<[{ count: bigint }]>(countQuery, ...params.slice(0, -2)),
    ]);

    const data = rows.map((row) => {
      const patientDisplay = this.buildPatientDisplay(row);
      const { patient_mrn, patient_first_name, patient_last_name, patient_display_name,
        patient_gender, patient_date_of_birth, patient_phone_number, patient_email,
        patient_national_id, patient_national_id_type, patient_nationality,
        patient_preferred_language, ...rest } = row;
      return { ...rest, patientDisplay };
    });

    return {
      data,
      pagination: { page, limit, total: Number(total[0]?.count ?? 0) },
    };
  }

  async getCancerDiagnosis(id: string) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT cd.*,
        p.mrn AS patient_mrn, p.display_name AS patient_display_name,
        p.first_name AS patient_first_name, p.last_name AS patient_last_name,
        p.date_of_birth AS patient_date_of_birth, p.gender AS patient_gender,
        p.phone_number AS patient_phone_number,
        (SELECT json_agg(ts ORDER BY ts.staging_date DESC)
         FROM plugin_oncology.tumor_staging ts
         WHERE ts.cancer_diagnosis_id = cd.id AND ts.tenant_id = cd.tenant_id
        ) as stagings,
        (SELECT json_agg(cp ORDER BY cp.created_at DESC)
         FROM plugin_oncology.oncology_care_plans cp
         WHERE cp.cancer_diagnosis_id = cd.id AND cp.tenant_id = cd.tenant_id AND cp.status != 'revised'
        ) as care_plans
      FROM plugin_oncology.cancer_diagnoses cd
      LEFT JOIN public.patients p ON p.id = cd.patient_id
      WHERE cd.id = $1::uuid AND cd.tenant_id = $2::uuid`,
      id,
      tenantId,
    );
    if (!results.length) throw new NotFoundException(`Cancer diagnosis '${id}' not found`);
    return results[0];
  }

  async createCancerDiagnosis(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    // Results from the candidate queue that led to this registration (optional).
    const candidateSources = this.parseCandidateSources(data.candidateSources);
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.cancer_diagnoses (
        id, tenant_id, patient_id, encounter_id, encounter_diagnosis_id,
        cancer_type, primary_site, primary_site_code, laterality,
        histology_morphology, morphology_code, icd_code, snomed_code,
        diagnosis_date, clinical_status, verification_status,
        grade, metastatic_status, is_recurrence,
        biomarkers, ecog_at_diagnosis, diagnosed_by, notes,
        created_at, updated_at
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid,
        $5, $6, $7, $8,
        $9, $10, $11, $12,
        $13::date, $14, $15,
        $16, $17, $18,
        $19::jsonb, $20, $21::uuid, $22,
        NOW(), NOW()
      ) RETURNING *`,
      tenantId,
      data.patientId,
      data.encounterId ?? null,
      data.encounterDiagnosisId ?? null,
      data.cancerType,
      data.primarySite,
      data.primarySiteCode ?? null,
      data.laterality ?? null,
      data.histologyMorphology ?? null,
      data.morphologyCode ?? null,
      data.icdCode ?? null,
      data.snomedCode ?? null,
      data.diagnosisDate,
      data.clinicalStatus ?? 'active',
      data.verificationStatus ?? 'confirmed',
      data.grade ?? null,
      data.metastaticStatus ?? 'unknown',
      data.isRecurrence ?? false,
      JSON.stringify(data.biomarkers ?? {}),
      data.ecogAtDiagnosis ?? null,
      (data.diagnosedBy as string) || this.getCurrentUserId(),
      data.notes ?? null,
    );
    const r = results[0];
    if (candidateSources.length > 0) {
      await this.recordCandidateDecisions(tenantId, r.patient_id, candidateSources, 'added', null, r.id);
    }
    await this.logTimelineEvent({
      patientId: r.patient_id,
      cancerDiagnosisId: r.id,
      eventType: 'diagnosis',
      eventDate: r.diagnosis_date ?? r.created_at,
      title: `Diagnosed: ${r.cancer_type}`,
      sourceEntity: 'cancer_diagnosis',
      sourceId: r.id,
      metadata: this.diagnosisEventMetadata(r),
      severity: 'milestone',
    });
    return r;
  }

  async updateCancerDiagnosis(id: string, data: Record<string, unknown>) {
    const r = await this.updateRow('cancer_diagnoses', id, data, {
      cancerType: { column: 'cancer_type', required: 'Cancer type' },
      primarySite: { column: 'primary_site', required: 'Primary site' },
      primarySiteCode: { column: 'primary_site_code' },
      laterality: { column: 'laterality' },
      histologyMorphology: { column: 'histology_morphology' },
      morphologyCode: { column: 'morphology_code' },
      icdCode: { column: 'icd_code' },
      snomedCode: { column: 'snomed_code' },
      diagnosisDate: { column: 'diagnosis_date', cast: 'date', required: 'Diagnosis date' },
      clinicalStatus: { column: 'clinical_status', required: 'Clinical status' },
      verificationStatus: { column: 'verification_status', required: 'Verification status' },
      grade: { column: 'grade' },
      metastaticStatus: { column: 'metastatic_status', required: 'Metastatic status' },
      isRecurrence: { column: 'is_recurrence', required: 'Recurrence' },
      biomarkers: { column: 'biomarkers', cast: 'jsonb', required: 'Biomarkers' },
      ecogAtDiagnosis: { column: 'ecog_at_diagnosis' },
      notes: { column: 'notes' },
    });
    if (!r) throw new NotFoundException(`Cancer diagnosis '${id}' not found`);
    await this.amendTimelineEvent({
      sourceId: r.id, eventType: 'diagnosis', title: `Diagnosed: ${r.cancer_type}`, eventDate: r.diagnosis_date,
      metadata: this.diagnosisEventMetadata(r),
    });
    return r;
  }

  private diagnosisEventMetadata(r: Record<string, any>) {
    return {
      cancerType: r.cancer_type, primarySite: r.primary_site, clinicalStatus: r.clinical_status,
      metastaticStatus: r.metastatic_status, grade: r.grade,
    };
  }

  // ============================================
  // Oncology Registry
  // ============================================

  async listRegistry(
    filters: { cancerType?: string | undefined; clinicalStatus?: string | undefined; search?: string | undefined } = {},
    page = 1,
    limit = 20,
  ) {
    const tenantId = this.getTenantId();
    let query = `
      SELECT cd.*,
        p.mrn                    as patient_mrn,
        p.first_name             as patient_first_name,
        p.last_name              as patient_last_name,
        p.display_name           as patient_display_name,
        p.gender                 as patient_gender,
        p.date_of_birth          as patient_date_of_birth,
        p.phone_number           as patient_phone_number,
        p.email                  as patient_email,
        p.national_id            as patient_national_id,
        p.national_id_type       as patient_national_id_type,
        p.nationality            as patient_nationality,
        p.preferred_language     as patient_preferred_language,
        (SELECT ts.stage_group FROM plugin_oncology.tumor_staging ts
         WHERE ts.cancer_diagnosis_id = cd.id AND ts.tenant_id = cd.tenant_id
         ORDER BY ts.staging_date DESC LIMIT 1
        ) as latest_stage,
        (SELECT ts.staging_system FROM plugin_oncology.tumor_staging ts
         WHERE ts.cancer_diagnosis_id = cd.id AND ts.tenant_id = cd.tenant_id
         ORDER BY ts.staging_date DESC LIMIT 1
        ) as latest_staging_system,
        (SELECT cp.status FROM plugin_oncology.oncology_care_plans cp
         WHERE cp.cancer_diagnosis_id = cd.id AND cp.tenant_id = cd.tenant_id
         AND cp.status <> 'cancelled'
         ORDER BY (cp.status IN ('draft', 'active', 'on_hold')) DESC, cp.created_at DESC LIMIT 1
        ) as care_plan_status
      FROM plugin_oncology.cancer_diagnoses cd
      LEFT JOIN public.patients p ON p.id = cd.patient_id
      WHERE cd.tenant_id = $1::uuid`;
    const filterParams: unknown[] = [tenantId];
    let filterIdx = 2;
    let filterClause = '';

    if (filters.cancerType) {
      filterClause += ` AND cd.cancer_type ILIKE $${filterIdx++}`;
      filterParams.push(`%${filters.cancerType}%`);
    }
    if (filters.clinicalStatus) {
      filterClause += ` AND cd.clinical_status = $${filterIdx++}`;
      filterParams.push(filters.clinicalStatus);
    }
    if (filters.search) {
      filterClause += ` AND (p.first_name ILIKE $${filterIdx} OR p.last_name ILIKE $${filterIdx} OR p.mrn ILIKE $${filterIdx} OR CONCAT(p.first_name, ' ', p.last_name) ILIKE $${filterIdx})`;
      filterParams.push(`%${filters.search}%`);
      filterIdx++;
    }

    query += filterClause;
    const countQuery = `
      SELECT COUNT(*) as count
      FROM plugin_oncology.cancer_diagnoses cd
      LEFT JOIN public.patients p ON p.id = cd.patient_id
      WHERE cd.tenant_id = $1::uuid` + filterClause;

    query += ` ORDER BY cd.diagnosis_date DESC LIMIT $${filterIdx++} OFFSET $${filterIdx++}`;
    const allParams = [...filterParams, limit, (page - 1) * limit];

    const [rows, total] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(query, ...allParams),
      this.prisma.$queryRawUnsafe<[{ count: bigint }]>(countQuery, ...filterParams),
    ]);

    const PATIENT_COLS = [
      'patient_mrn', 'patient_first_name', 'patient_last_name', 'patient_display_name',
      'patient_gender', 'patient_date_of_birth', 'patient_phone_number', 'patient_email',
      'patient_national_id', 'patient_national_id_type', 'patient_nationality',
      'patient_preferred_language',
    ];

    const data = rows.map((row) => {
      const patientDisplay = this.buildPatientDisplay(row);
      const clean = { ...row, patientDisplay };
      PATIENT_COLS.forEach((k) => delete clean[k]);
      return clean;
    });

    return {
      data,
      pagination: { page, limit, total: Number(total[0]?.count ?? 0) },
    };
  }

  // ============================================
  // Registry Candidate Queue
  // ============================================

  /**
   * Patients not yet in the registry whose recent finalised results point to
   * cancer: malignant pathology, suspicious imaging, a coded C00–C97/D00–D09
   * diagnosis, or an abnormal oncology tumour marker. Computed on read from
   * clinical results (tenant-scoped); results a clinician has already acted on
   * (registry_candidate_decisions) are left out. See registry-candidates.ts.
   */
  async listRegistryCandidates(
    filters: { days?: number | undefined; search?: string | undefined; strength?: string | undefined; patientId?: string | undefined } = {},
  ) {
    const tenantId = this.getTenantId();
    const days = Math.min(Math.max(filters.days ?? 180, 1), 730);
    const patientFilter = filters.patientId ? ` AND x.patient_id = $3::uuid` : '';
    const params: unknown[] = [tenantId, days, ...(filters.patientId ? [filters.patientId] : [])];

    // Shared exclusions: patient already registered, or this result already decided.
    const notDecided = (type: string, idCol: string) => `
      AND NOT EXISTS (SELECT 1 FROM plugin_oncology.cancer_diagnoses cd
                      WHERE cd.tenant_id = x.tenant_id AND cd.patient_id = x.patient_id)
      AND NOT EXISTS (SELECT 1 FROM plugin_oncology.registry_candidate_decisions d
                      WHERE d.tenant_id = x.tenant_id AND d.source_type = '${type}' AND d.source_id = ${idCol})`;

    const [pathology, imaging, diagnoses, markers] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT x.id, x.patient_id, x.order_id, x.diagnosis, x.comment, x.specimen_type, co.order_name,
                COALESCE(x.verified_at, x.reported_at, x.updated_at) AS result_at
         FROM pathology_reports x
         LEFT JOIN clinical_orders co ON co.id = x.order_id
         WHERE x.tenant_id = $1::uuid AND x.report_status IN ('FINAL', 'AMENDED')
           AND COALESCE(x.verified_at, x.reported_at, x.updated_at) >= NOW() - ($2::int * INTERVAL '1 day')
           ${patientFilter} ${notDecided('pathology', 'x.id')}
         ORDER BY result_at DESC LIMIT 500`,
        ...params,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT x.id, x.patient_id, x.order_id, x.impression, x.findings, x.modality, x.body_part, co.order_name,
                COALESCE(x.reviewed_at, x.reported_at, x.updated_at) AS result_at
         FROM imaging_reports x
         LEFT JOIN clinical_orders co ON co.id = x.order_id
         WHERE x.tenant_id = $1::uuid AND x.report_status IN ('FINAL', 'AMENDED')
           AND COALESCE(x.reviewed_at, x.reported_at, x.updated_at) >= NOW() - ($2::int * INTERVAL '1 day')
           ${patientFilter} ${notDecided('imaging', 'x.id')}
         ORDER BY result_at DESC LIMIT 500`,
        ...params,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT x.id, x.patient_id, x.icd_code, x.diagnosis_name, x.diagnosis_type, x.diagnosed_at AS result_at
         FROM encounter_diagnoses x
         WHERE x.tenant_id = $1::uuid
           AND x.diagnosis_type IN ('primary', 'secondary')
           AND (x.icd_code ~* '^C[0-9]{2}' OR x.icd_code ~* '^D0[0-9]')
           AND x.diagnosed_at >= NOW() - ($2::int * INTERVAL '1 day')
           ${patientFilter} ${notDecided('diagnosis', 'x.id')}
         ORDER BY result_at DESC LIMIT 500`,
        ...params,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT lri.id, x.patient_id, x.order_id, lri.test_name, lri.value_numeric, lri.value_string, lri.unit,
                lri.ref_range_high, lri.ref_range_text, lri.interpretation,
                COALESCE(x.verified_at, x.reported_at, x.updated_at) AS result_at
         FROM lab_result_items lri
         JOIN lab_reports x ON x.id = lri.lab_report_id
         WHERE x.tenant_id = $1::uuid AND x.report_status IN ('FINAL', 'AMENDED')
           AND (lri.abnormal_flag = true OR lri.critical_flag = true OR lri.interpretation IN ('high', 'critical_high', 'abnormal'))
           -- Catalogue rows are tenant-specific or global (tenant_id NULL, as 02-lab-test-catalog.sql seeds them).
           AND lri.test_code IN (SELECT loinc_code FROM lab_test_master
                                 WHERE (tenant_id = x.tenant_id OR tenant_id IS NULL) AND test_category = 'Oncology')
           AND COALESCE(x.verified_at, x.reported_at, x.updated_at) >= NOW() - ($2::int * INTERVAL '1 day')
           ${patientFilter} ${notDecided('tumor_marker', 'lri.id')}
         ORDER BY result_at DESC LIMIT 500`,
        ...params,
      ),
    ]);

    const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
    const evidence: Array<CandidateEvidence & { patientId: string }> = [];

    for (const r of pathology) {
      const m = classifyPathology(r);
      if (!m) continue;
      evidence.push({
        patientId: r.patient_id, sourceType: 'pathology', sourceId: r.id, strength: 'high',
        title: r.order_name || (r.specimen_type ? `Pathology — ${r.specimen_type}` : 'Pathology report'),
        excerpt: m.excerpt, matchedTerms: m.matchedTerms, resultAt: iso(r.result_at), orderId: r.order_id,
      });
    }
    for (const r of imaging) {
      const m = classifyImaging(r);
      if (!m) continue;
      evidence.push({
        patientId: r.patient_id, sourceType: 'imaging', sourceId: r.id, strength: 'medium',
        title: r.order_name || [r.modality, r.body_part].filter(Boolean).join(' ') || 'Imaging report',
        excerpt: m.excerpt, matchedTerms: m.matchedTerms, resultAt: iso(r.result_at), orderId: r.order_id,
      });
    }
    for (const r of diagnoses) {
      if (!isCancerIcdCode(r.icd_code)) continue;
      evidence.push({
        patientId: r.patient_id, sourceType: 'diagnosis', sourceId: r.id, strength: 'high',
        title: 'Coded diagnosis', excerpt: `${r.icd_code} — ${r.diagnosis_name}`,
        matchedTerms: [r.icd_code], resultAt: iso(r.result_at), icdCode: r.icd_code, orderId: null,
      });
    }
    for (const r of markers) {
      const value = r.value_numeric != null ? String(Number(r.value_numeric)) : (r.value_string ?? '');
      const ref = r.ref_range_high != null ? ` (ref ≤ ${Number(r.ref_range_high)})` : r.ref_range_text ? ` (ref ${r.ref_range_text})` : '';
      evidence.push({
        patientId: r.patient_id, sourceType: 'tumor_marker', sourceId: r.id, strength: 'low',
        title: r.test_name, excerpt: `${value}${r.unit ? ` ${r.unit}` : ''}${ref} — above normal`,
        matchedTerms: [r.test_name], resultAt: iso(r.result_at), orderId: r.order_id,
      });
    }

    let groups = groupByPatient(evidence);
    if (filters.strength) groups = groups.filter((g) => g.strength === filters.strength);
    if (groups.length === 0) return { data: [], total: 0 };

    const patients = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT p.id as patient_id, p.mrn as patient_mrn, p.first_name as patient_first_name,
              p.last_name as patient_last_name, p.display_name as patient_display_name,
              p.gender as patient_gender, p.date_of_birth as patient_date_of_birth
       FROM public.patients p
       WHERE p.tenant_id = $1::uuid AND p.id = ANY($2::uuid[])`,
      tenantId, groups.map((g) => g.patientId),
    );
    const byId = new Map(patients.map((p) => [p.patient_id, this.buildPatientDisplay(p)]));

    let data = groups.map((g) => ({ ...g, patientDisplay: byId.get(g.patientId) ?? null }));
    if (filters.search) {
      const q = filters.search.toLowerCase();
      data = data.filter((d) => {
        const p = d.patientDisplay;
        return !!p && [p.displayName, p.mrn, `${p.firstName} ${p.lastName}`].some((s) => s?.toLowerCase().includes(q));
      });
    }
    return { data, total: data.length };
  }

  /** Records a clinician's decision on candidate evidence so it leaves the queue. */
  private async recordCandidateDecisions(
    tenantId: string,
    patientId: string,
    sources: Array<{ sourceType: CandidateSourceType; sourceId: string }>,
    decision: 'added' | 'dismissed',
    reason: string | null,
    cancerDiagnosisId: string | null,
  ) {
    const userId = this.getCurrentUserId();
    for (const s of sources) {
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO plugin_oncology.registry_candidate_decisions
           (id, tenant_id, patient_id, source_type, source_id, decision, reason, cancer_diagnosis_id, decided_by, decided_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::uuid, $5, $6, $7::uuid, $8::uuid, NOW())
         ON CONFLICT (tenant_id, source_type, source_id) DO UPDATE SET
           decision = EXCLUDED.decision, reason = EXCLUDED.reason,
           cancer_diagnosis_id = EXCLUDED.cancer_diagnosis_id,
           decided_by = EXCLUDED.decided_by, decided_at = NOW()`,
        tenantId, patientId, s.sourceType, s.sourceId, decision, reason, cancerDiagnosisId, userId,
      );
    }
  }

  private parseCandidateSources(raw: unknown): Array<{ sourceType: CandidateSourceType; sourceId: string }> {
    if (raw == null) return [];
    if (!Array.isArray(raw)) throw new BadRequestException('candidateSources must be an array');
    return raw.map((s) => {
      const { sourceType, sourceId } = (s ?? {}) as Record<string, unknown>;
      if (!isCandidateSourceType(sourceType) || typeof sourceId !== 'string' || !UUID_RE.test(sourceId)) {
        throw new BadRequestException('Each candidate source needs a valid sourceType and sourceId');
      }
      return { sourceType, sourceId };
    });
  }

  /** Dismisses a candidate: the listed results are marked reviewed and leave the queue. */
  async dismissRegistryCandidate(patientId: string, body: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    if (!UUID_RE.test(patientId)) throw new BadRequestException('Invalid patientId');
    const sources = this.parseCandidateSources(body.sources);
    if (sources.length === 0) throw new BadRequestException('sources is required');
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null;
    if (!reason) throw new BadRequestException('A reason is required to dismiss a candidate');
    await this.recordCandidateDecisions(tenantId, patientId, sources, 'dismissed', reason, null);
    return { patientId, dismissed: sources.length };
  }

  // ============================================
  // Oncology Dashboard
  // ============================================

  /**
   * One-call summary for the Oncology Dashboard: caseload, the day's chemo and
   * radiation work, approvals waiting across the service, tumour board and
   * care-pathway gaps. Every query is tenant-scoped; `date` is the board day.
   */
  async getDashboard(date?: string) {
    const tenantId = this.getTenantId();
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10);
    const n = (v: unknown) => Number(v ?? 0);
    const ACTIVE_DISEASE = `('active','recurrence','relapsed')`;

    const [caseload, statusRows, cancerTypeRows, gaps, chemo, dayCare, radiation, tumorBoard, plans, boardCases, actionOrders] =
      await Promise.all([
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT
             COUNT(DISTINCT patient_id) FILTER (WHERE clinical_status IN ${ACTIVE_DISEASE}) AS active_patients,
             COUNT(DISTINCT patient_id) AS registered_patients,
             COUNT(*) FILTER (WHERE diagnosis_date > $2::date - INTERVAL '30 days' AND diagnosis_date <= $2::date) AS new_last_30,
             COUNT(*) FILTER (WHERE clinical_status IN ${ACTIVE_DISEASE} AND metastatic_status = 'distant') AS metastatic
           FROM plugin_oncology.cancer_diagnoses WHERE tenant_id = $1::uuid`,
          tenantId, day,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT clinical_status AS key, COUNT(*) AS count FROM plugin_oncology.cancer_diagnoses
           WHERE tenant_id = $1::uuid GROUP BY clinical_status`,
          tenantId,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT cancer_type AS key, COUNT(*) AS count FROM plugin_oncology.cancer_diagnoses
           WHERE tenant_id = $1::uuid AND clinical_status IN ${ACTIVE_DISEASE}
           GROUP BY cancer_type ORDER BY COUNT(*) DESC, cancer_type LIMIT 8`,
          tenantId,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT
             COUNT(*) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM plugin_oncology.tumor_staging ts
               WHERE ts.cancer_diagnosis_id = cd.id AND ts.tenant_id = cd.tenant_id)) AS unstaged,
             COUNT(*) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM plugin_oncology.oncology_care_plans cp
               WHERE cp.cancer_diagnosis_id = cd.id AND cp.tenant_id = cd.tenant_id
                 AND cp.status IN ('draft','active','on_hold'))) AS without_care_plan,
             COUNT(*) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM plugin_oncology.tumor_board_cases tb
               WHERE tb.cancer_diagnosis_id = cd.id AND tb.tenant_id = cd.tenant_id)) AS not_discussed
           FROM plugin_oncology.cancer_diagnoses cd
           WHERE cd.tenant_id = $1::uuid AND cd.clinical_status IN ${ACTIVE_DISEASE}`,
          tenantId,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT
             COUNT(*) FILTER (WHERE scheduled_date = $2::date AND status <> 'cancelled') AS today_total,
             COUNT(*) FILTER (WHERE scheduled_date = $2::date AND status = 'in_progress') AS today_in_progress,
             COUNT(*) FILTER (WHERE scheduled_date = $2::date AND status = 'completed') AS today_completed,
             COUNT(*) FILTER (WHERE status = 'pending') AS awaiting_approval,
             COUNT(*) FILTER (WHERE status = 'approved') AS awaiting_verification,
             COUNT(*) FILTER (WHERE status = 'held') AS held
           FROM plugin_oncology.chemo_orders WHERE tenant_id = $1::uuid`,
          tenantId, day,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT
             COUNT(*) FILTER (WHERE status NOT IN ('skipped','cancelled')) AS total,
             COUNT(*) FILTER (WHERE status = 'planned') AS planned,
             COUNT(*) FILTER (WHERE status = 'ordered') AS ordered,
             COUNT(*) FILTER (WHERE status = 'given') AS given,
             COUNT(*) FILTER (WHERE status = 'held') AS held
           FROM plugin_oncology.treatment_days WHERE tenant_id = $1::uuid AND scheduled_date = $2::date`,
          tenantId, day,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT
             (SELECT COUNT(*) FROM plugin_oncology.radiation_prescriptions
               WHERE tenant_id = $1::uuid AND status = 'ACTIVE') AS active_courses,
             (SELECT COUNT(*) FROM plugin_oncology.radiation_prescriptions
               WHERE tenant_id = $1::uuid AND status = 'DRAFT') AS awaiting_approval,
             (SELECT COUNT(*) FROM plugin_oncology.radiation_fractions
               WHERE tenant_id = $1::uuid AND planned_date = $2::date AND status <> 'CANCELLED') AS fractions_today,
             (SELECT COUNT(*) FROM plugin_oncology.radiation_fractions
               WHERE tenant_id = $1::uuid AND planned_date = $2::date AND status = 'DELIVERED') AS fractions_delivered,
             (SELECT COUNT(*) FROM plugin_oncology.radiation_fractions
               WHERE tenant_id = $1::uuid AND planned_date = $2::date AND status = 'MISSED') AS fractions_missed`,
          tenantId, day,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT
             COUNT(*) FILTER (WHERE meeting_date = $2::date) AS today,
             COUNT(*) FILTER (WHERE meeting_date >= $2::date AND meeting_date < $2::date + 7
                              AND status IN ('scheduled','in_review')) AS next_7_days,
             COUNT(*) FILTER (WHERE meeting_date < $2::date AND status IN ('scheduled','in_review')) AS overdue
           FROM plugin_oncology.tumor_board_cases WHERE tenant_id = $1::uuid`,
          tenantId, day,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT
             (SELECT COUNT(*) FROM plugin_oncology.oncology_care_plans
               WHERE tenant_id = $1::uuid AND status = 'draft') AS care_plans_draft,
             (SELECT COUNT(*) FROM plugin_oncology.oncology_care_plans
               WHERE tenant_id = $1::uuid AND status = 'active') AS care_plans_active,
             (SELECT COUNT(*) FROM plugin_oncology.treatment_plans
               WHERE tenant_id = $1::uuid AND status = 'active') AS schedules_active,
             (SELECT COUNT(*) FROM plugin_oncology.treatment_plans
               WHERE tenant_id = $1::uuid AND status = 'on_hold') AS schedules_on_hold`,
          tenantId,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT tbc.id, tbc.patient_id, tbc.meeting_date, tbc.status, cd.cancer_type, cd.primary_site,
             p.mrn AS patient_mrn, p.first_name AS patient_first_name, p.last_name AS patient_last_name,
             p.display_name AS patient_display_name, p.gender AS patient_gender, p.date_of_birth AS patient_date_of_birth
           FROM plugin_oncology.tumor_board_cases tbc
           JOIN plugin_oncology.cancer_diagnoses cd ON cd.id = tbc.cancer_diagnosis_id AND cd.tenant_id = tbc.tenant_id
           LEFT JOIN public.patients p ON p.id = tbc.patient_id
           WHERE tbc.tenant_id = $1::uuid AND tbc.status IN ('scheduled','in_review')
             AND tbc.meeting_date >= $2::date - 30
           ORDER BY tbc.meeting_date ASC LIMIT 6`,
          tenantId, day,
        ),
        this.prisma.$queryRawUnsafe<any[]>(
          `SELECT co.id, co.patient_id, co.scheduled_date, co.status, co.cycle_number,
             cp.code AS protocol_code, cp.name AS protocol_name,
             p.mrn AS patient_mrn, p.first_name AS patient_first_name, p.last_name AS patient_last_name,
             p.display_name AS patient_display_name, p.gender AS patient_gender, p.date_of_birth AS patient_date_of_birth
           FROM plugin_oncology.chemo_orders co
           JOIN plugin_oncology.chemo_protocols cp ON cp.id = co.protocol_id
           LEFT JOIN public.patients p ON p.id = co.patient_id
           WHERE co.tenant_id = $1::uuid AND co.status IN ('pending','approved','held')
           ORDER BY co.scheduled_date ASC LIMIT 8`,
          tenantId,
        ),
      ]);

    const counts = (rows: any[]) => rows.map((r) => ({ key: String(r.key ?? 'unknown'), count: n(r.count) }));
    const patient = (r: any) => {
      const display = this.buildPatientDisplay(r);
      return display
        ? { patientId: display.patientId, mrn: display.mrn, displayName: display.displayName, gender: display.gender, age: display.age }
        : null;
    };
    const isoDate = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : null);
    const [c, g, ch, dc, rt, tb, pl] = [caseload[0], gaps[0], chemo[0], dayCare[0], radiation[0], tumorBoard[0], plans[0]];

    return {
      date: day,
      generatedAt: new Date().toISOString(),
      caseload: {
        activePatients: n(c?.active_patients),
        registeredPatients: n(c?.registered_patients),
        newDiagnosesLast30Days: n(c?.new_last_30),
        metastatic: n(c?.metastatic),
        byClinicalStatus: counts(statusRows),
        byCancerType: counts(cancerTypeRows),
      },
      pathwayGaps: {
        unstaged: n(g?.unstaged),
        withoutCarePlan: n(g?.without_care_plan),
        notDiscussedAtTumorBoard: n(g?.not_discussed),
      },
      chemo: {
        ordersToday: n(ch?.today_total),
        inProgressToday: n(ch?.today_in_progress),
        completedToday: n(ch?.today_completed),
        awaitingApproval: n(ch?.awaiting_approval),
        awaitingVerification: n(ch?.awaiting_verification),
        held: n(ch?.held),
      },
      dayCare: {
        scheduled: n(dc?.total),
        notYetOrdered: n(dc?.planned),
        ordered: n(dc?.ordered),
        given: n(dc?.given),
        held: n(dc?.held),
      },
      radiation: {
        activeCourses: n(rt?.active_courses),
        prescriptionsAwaitingApproval: n(rt?.awaiting_approval),
        fractionsToday: n(rt?.fractions_today),
        fractionsDelivered: n(rt?.fractions_delivered),
        fractionsMissed: n(rt?.fractions_missed),
      },
      tumorBoard: {
        today: n(tb?.today),
        next7Days: n(tb?.next_7_days),
        overdue: n(tb?.overdue),
        upcoming: boardCases.map((r) => ({
          id: r.id,
          meetingDate: isoDate(r.meeting_date),
          status: r.status,
          cancerType: r.cancer_type,
          primarySite: r.primary_site,
          patient: patient(r),
        })),
      },
      plans: {
        carePlansDraft: n(pl?.care_plans_draft),
        carePlansActive: n(pl?.care_plans_active),
        schedulesActive: n(pl?.schedules_active),
        schedulesOnHold: n(pl?.schedules_on_hold),
      },
      ordersNeedingAction: actionOrders.map((r) => ({
        id: r.id,
        scheduledDate: isoDate(r.scheduled_date),
        status: r.status,
        cycleNumber: r.cycle_number,
        protocolCode: r.protocol_code,
        protocolName: r.protocol_name,
        patient: patient(r),
      })),
    };
  }

  /**
   * Population health view of the cancer registry: who is affected (age,
   * gender, place), how they present (stage at diagnosis), how quickly they
   * reach treatment and how they are doing. The cohort is every diagnosis
   * dated within `months` of today (0 = all time), tenant-scoped.
   */
  async getPopulationHealth(months = 0) {
    const tenantId = this.getTenantId();
    const window = Number.isInteger(months) && months > 0 && months <= 240 ? months : 0;

    // One set-based pass: the cohort joined to pre-aggregated lookups (first
    // staging, first care-plan intent, earliest chemo / schedule / RT start),
    // returning one small row per diagnosis. Every breakdown below is grouped
    // in memory from these rows, so the cohort is computed once.
    const rows = await this.prisma.$queryRawUnsafe<
      Array<{
        patient_id: string;
        cancer_type: string;
        dx_month: string;
        clinical_status: string;
        metastatic_status: string;
        is_recurrence: boolean;
        gender: string | null;
        city: string | null;
        age_at_dx: number | null;
        stage_raw: string | null;
        intent: string | null;
        days_to_treatment: number | null;
      }>
    >(
      `WITH cohort AS (
         SELECT cd.id, cd.patient_id, cd.cancer_type, cd.diagnosis_date, cd.clinical_status,
           cd.metastatic_status, cd.is_recurrence
         FROM plugin_oncology.cancer_diagnoses cd
         WHERE cd.tenant_id = $1::uuid
           AND ($2::int = 0 OR cd.diagnosis_date > CURRENT_DATE - make_interval(months => $2::int))
       ),
       first_stage AS (
         SELECT DISTINCT ON (ts.cancer_diagnosis_id) ts.cancer_diagnosis_id AS id, ts.stage_group
         FROM plugin_oncology.tumor_staging ts JOIN cohort c ON c.id = ts.cancer_diagnosis_id
         WHERE ts.tenant_id = $1::uuid
         ORDER BY ts.cancer_diagnosis_id, ts.staging_date ASC, ts.created_at ASC
       ),
       first_intent AS (
         SELECT DISTINCT ON (cp.cancer_diagnosis_id) cp.cancer_diagnosis_id AS id, cp.treatment_intent
         FROM plugin_oncology.oncology_care_plans cp JOIN cohort c ON c.id = cp.cancer_diagnosis_id
         WHERE cp.tenant_id = $1::uuid AND cp.status <> 'cancelled'
         ORDER BY cp.cancer_diagnosis_id, cp.created_at ASC
       ),
       starts AS (
         SELECT id, MIN(start_date) AS first_treatment FROM (
           SELECT co.cancer_diagnosis_id AS id, co.scheduled_date AS start_date
           FROM plugin_oncology.chemo_orders co
           WHERE co.tenant_id = $1::uuid AND co.status NOT IN ('draft','cancelled')
           UNION ALL
           SELECT tp.cancer_diagnosis_id, tp.start_date
           FROM plugin_oncology.treatment_plans tp
           WHERE tp.tenant_id = $1::uuid AND tp.status <> 'cancelled'
           UNION ALL
           SELECT rp.cancer_profile_id, rp.planned_start_date
           FROM plugin_oncology.radiation_prescriptions rp
           WHERE rp.tenant_id = $1::uuid AND rp.status <> 'CANCELLED'
         ) s WHERE id IS NOT NULL AND start_date IS NOT NULL GROUP BY id
       )
       SELECT c.patient_id, c.cancer_type, to_char(c.diagnosis_date, 'YYYY-MM') AS dx_month,
         c.clinical_status, c.metastatic_status, c.is_recurrence,
         p.gender, NULLIF(TRIM(p.city), '') AS city,
         EXTRACT(YEAR FROM age(c.diagnosis_date, p.date_of_birth))::int AS age_at_dx,
         fs.stage_group AS stage_raw, fi.treatment_intent AS intent,
         CASE WHEN st.first_treatment >= c.diagnosis_date
              THEN (st.first_treatment - c.diagnosis_date)::int END AS days_to_treatment
       FROM cohort c
       LEFT JOIN public.patients p ON p.id = c.patient_id
       LEFT JOIN first_stage fs ON fs.id = c.id
       LEFT JOIN first_intent fi ON fi.id = c.id
       LEFT JOIN starts st ON st.id = c.id`,
      tenantId,
      window,
    );

    // Stage at diagnosis folded to 0, I–IV or Unstaged (IIIB → III, is/Tis → 0).
    const stageOf = (raw: string | null): string => {
      const s = (raw ?? '').trim().replace(/^stage\s*/i, '');
      if (!s) return 'Unstaged';
      if (/^(0|is|tis)/i.test(s)) return '0';
      if (/^IV/i.test(s)) return 'IV';
      if (/^III/i.test(s)) return 'III';
      if (/^II/i.test(s)) return 'II';
      if (/^I/i.test(s)) return 'I';
      return 'Unstaged';
    };
    // Cancers with population screening programmes (breast, cervix, oral cavity, colorectum).
    const screenableOf = (type: string): string | null =>
      /breast/i.test(type) ? 'Breast'
        : /cervi/i.test(type) ? 'Cervical'
          : /(oral|mouth|tongue|buccal|lip)/i.test(type) ? 'Oral'
            : /(colorectal|colon|rect)/i.test(type) ? 'Colorectal'
              : null;
    const bandOf = (age: number | null): string =>
      age === null ? 'Unknown' : age < 18 ? '0-17' : age < 40 ? '18-39' : age < 50 ? '40-49' : age < 60 ? '50-59' : age < 70 ? '60-69' : '70+';
    const genderOf = (g: string | null): 'male' | 'female' | 'other' => {
      const v = (g ?? '').toLowerCase();
      return v === 'male' || v === 'm' ? 'male' : v === 'female' || v === 'f' ? 'female' : 'other';
    };
    /** Same as PERCENTILE_CONT(0.5): linear interpolation, nulls ignored, one decimal. */
    const median = (values: Array<number | null>): number | null => {
      const v = values.filter((x): x is number => x !== null).sort((a, b) => a - b);
      if (v.length === 0) return null;
      const mid = (v.length - 1) / 2;
      const m = v[Math.floor(mid)] + (v[Math.ceil(mid)] - v[Math.floor(mid)]) * (mid - Math.floor(mid));
      return Math.round(m * 10) / 10;
    };
    const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
    const byCount = <T extends { count: number }>(a: T & { key: string }, b: T & { key: string }) =>
      b.count - a.count || a.key.localeCompare(b.key);
    const tally = (keys: string[]) => {
      const m = new Map<string, number>();
      for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
      return [...m.entries()].map(([key, count]) => ({ key, count })).sort(byCount);
    };

    const cohort = rows.map((r) => ({
      ...r,
      stage: stageOf(r.stage_raw),
      age: r.age_at_dx === null ? null : Number(r.age_at_dx),
      days: r.days_to_treatment === null ? null : Number(r.days_to_treatment),
    }));
    const STAGED = new Set(['0', 'I', 'II', 'III', 'IV']);
    const LATE = new Set(['III', 'IV']);
    const groupStats = (items: typeof cohort) => {
      const staged = items.filter((r) => STAGED.has(r.stage)).length;
      return {
        staged,
        late: items.filter((r) => LATE.has(r.stage)).length,
        remission: items.filter((r) => r.clinical_status === 'remission' || r.clinical_status === 'resolved').length,
      };
    };

    const all = groupStats(cohort);
    const withDays = cohort.filter((r) => r.days !== null);
    const withIntent = cohort.filter((r) => r.intent !== null);

    // Last 12 calendar months (server time), zero-filled.
    const now = new Date();
    const monthKeys = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    });
    const perMonth = new Map(tally(cohort.map((r) => r.dx_month)).map((x) => [x.key, x.count]));

    const BANDS = ['0-17', '18-39', '40-49', '50-59', '60-69', '70+', 'Unknown'];
    const STAGES = ['0', 'I', 'II', 'III', 'IV', 'Unstaged'];
    const types = new Map<string, typeof cohort>();
    for (const r of cohort) types.set(r.cancer_type, [...(types.get(r.cancer_type) ?? []), r]);
    const screen = new Map<string, typeof cohort>();
    for (const r of cohort) {
      const programme = screenableOf(r.cancer_type);
      if (programme) screen.set(programme, [...(screen.get(programme) ?? []), r]);
    }
    const cityPatients = new Map<string, Set<string>>();
    for (const r of cohort) {
      const key = r.city ?? 'Not recorded';
      cityPatients.set(key, (cityPatients.get(key) ?? new Set()).add(r.patient_id));
    }

    return {
      months: window,
      generatedAt: new Date().toISOString(),
      summary: {
        diagnoses: cohort.length,
        patients: new Set(cohort.map((r) => r.patient_id)).size,
        medianAgeAtDiagnosis: median(cohort.map((r) => r.age)),
        lateStagePercent: pct(all.late, all.staged),
        stagedPercent: pct(all.staged, cohort.length),
        metastaticPercent: pct(cohort.filter((r) => r.metastatic_status === 'distant').length, cohort.length),
        medianDaysToTreatment: median(cohort.map((r) => r.days)),
        treatedWithin30DaysPercent: pct(withDays.filter((r) => (r.days as number) <= 30).length, withDays.length),
        withTreatmentDate: withDays.length,
        recurrencePercent: pct(
          cohort.filter((r) => r.clinical_status === 'recurrence' || r.clinical_status === 'relapsed' || r.is_recurrence).length,
          cohort.length,
        ),
        remissionPercent: pct(all.remission, cohort.length),
        curativeIntentPercent: pct(withIntent.filter((r) => r.intent === 'curative').length, withIntent.length),
      },
      incidenceByMonth: monthKeys.map((month) => ({ month, count: perMonth.get(month) ?? 0 })),
      ageGender: BANDS.map((band) => {
        const inBand = cohort.filter((r) => bandOf(r.age) === band);
        return {
          band,
          male: inBand.filter((r) => genderOf(r.gender) === 'male').length,
          female: inBand.filter((r) => genderOf(r.gender) === 'female').length,
          other: inBand.filter((r) => genderOf(r.gender) === 'other').length,
        };
      }).filter((r) => r.band !== 'Unknown' || r.male + r.female + r.other > 0),
      stageAtDiagnosis: STAGES.map((stage) => ({ stage, count: cohort.filter((r) => r.stage === stage).length })),
      byCancerType: [...types.entries()]
        .map(([key, items]) => ({ key, count: items.length, items }))
        .sort(byCount)
        .slice(0, 10)
        .map(({ key, items }) => {
          const g = groupStats(items);
          return {
            cancerType: key,
            diagnoses: items.length,
            medianAge: median(items.map((r) => r.age)),
            lateStagePercent: pct(g.late, g.staged),
            medianDaysToTreatment: median(items.map((r) => r.days)),
            remissionPercent: pct(g.remission, items.length),
          };
        }),
      byCity: [...cityPatients.entries()].map(([key, ids]) => ({ key, count: ids.size })).sort(byCount).slice(0, 8),
      byClinicalStatus: tally(cohort.map((r) => r.clinical_status)),
      byTreatmentIntent: tally(cohort.map((r) => r.intent ?? 'not_set')),
      screenableCancers: [...screen.entries()]
        .map(([key, items]) => ({ key, count: items.length, items }))
        .sort(byCount)
        .map(({ key, items }) => {
          const g = groupStats(items);
          return { programme: key, diagnoses: items.length, lateStagePercent: pct(g.late, g.staged) };
        }),
    };
  }

  async getPatientCancerSummary(patientId: string) {
    const tenantId = this.getTenantId();

    const [diagnosisRows, stagings, tumorBoardCases, carePlans] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT cd.*,
           p.mrn as patient_mrn, p.first_name as patient_first_name,
           p.last_name as patient_last_name, p.display_name as patient_display_name,
           p.gender as patient_gender, p.date_of_birth as patient_date_of_birth
         FROM plugin_oncology.cancer_diagnoses cd
         LEFT JOIN public.patients p ON p.id = cd.patient_id
         WHERE cd.tenant_id = $1::uuid AND cd.patient_id = $2::uuid ORDER BY cd.diagnosis_date DESC`,
        tenantId, patientId,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.tumor_staging WHERE tenant_id = $1::uuid AND patient_id = $2::uuid ORDER BY staging_date DESC`,
        tenantId, patientId,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.tumor_board_cases WHERE tenant_id = $1::uuid AND patient_id = $2::uuid ORDER BY meeting_date DESC`,
        tenantId, patientId,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.oncology_care_plans WHERE tenant_id = $1::uuid AND patient_id = $2::uuid ORDER BY created_at DESC`,
        tenantId, patientId,
      ),
    ]);

    // Same patient shape as the diagnosis list (patientDisplay, no flat patient_* columns).
    const diagnoses = diagnosisRows.map((row) => {
      const patientDisplay = this.buildPatientDisplay(row);
      const { patient_mrn, patient_first_name, patient_last_name, patient_display_name,
        patient_gender, patient_date_of_birth, ...rest } = row;
      return { ...rest, patientDisplay };
    });

    return { diagnoses, stagings, tumorBoardCases, carePlans };
  }

  /**
   * Most recent FINAL/AMENDED result for each oncology tumor-marker test the
   * patient has on file, matched against the lab catalog (lab_test_master)
   * rather than a hardcoded LOINC list so new oncology tests are picked up
   * automatically. Read-only display only - not used for any safety gating.
   */
  async getRelevantLabs(patientId: string) {
    const tenantId = this.getTenantId();

    return this.prisma.$queryRawUnsafe<any[]>(
      `SELECT DISTINCT ON (lri.test_code)
         lri.test_code, lri.test_name, lri.value_numeric, lri.value_string, lri.value_code,
         lri.unit, lri.ref_range_low, lri.ref_range_high, lri.ref_range_text,
         lri.interpretation, lri.abnormal_flag, lri.critical_flag, lr.reported_at
       FROM lab_result_items lri
       JOIN lab_reports lr ON lr.id = lri.lab_report_id
       WHERE lr.patient_id = $1::uuid AND lr.tenant_id = $2::uuid
         AND lr.report_status IN ('FINAL', 'AMENDED')
         AND lri.test_code IN (SELECT loinc_code FROM lab_test_master WHERE test_category = 'Oncology')
       ORDER BY lri.test_code, lr.reported_at DESC`,
      patientId, tenantId,
    );
  }

  /**
   * Every FINAL/AMENDED result of the patient's oncology tumour-marker tests
   * (lab catalog category 'Oncology'), oldest first — for trend charts.
   * Read-only display; not used for safety gating.
   */
  async getLabHistory(patientId: string) {
    const tenantId = this.getTenantId();

    return this.prisma.$queryRawUnsafe<any[]>(
      `SELECT lri.test_code, lri.test_name, lri.value_numeric, lri.unit,
              lri.ref_range_low, lri.ref_range_high, lri.abnormal_flag,
              COALESCE(lr.collection_date, lr.reported_at) AS observed_at
       FROM lab_result_items lri
       JOIN lab_reports lr ON lr.id = lri.lab_report_id
       WHERE lr.patient_id = $1::uuid AND lr.tenant_id = $2::uuid
         AND lr.report_status IN ('FINAL', 'AMENDED')
         AND lri.value_numeric IS NOT NULL
         AND lri.test_code IN (SELECT loinc_code FROM lab_test_master WHERE test_category = 'Oncology')
       ORDER BY lri.test_code, observed_at`,
      patientId, tenantId,
    );
  }

  // ============================================
  // Tumor Staging
  // ============================================

  async listStagings(
    filters: {
      patientId?: string | undefined;
      cancerDiagnosisId?: string | undefined;
      stagingType?: string | undefined;
      search?: string | undefined;
    } = {},
    page = 1,
    limit = 20,
  ) {
    const tenantId = this.getTenantId();
    const fromClause = `
      FROM plugin_oncology.tumor_staging ts
      JOIN plugin_oncology.cancer_diagnoses cd ON ts.cancer_diagnosis_id = cd.id
      LEFT JOIN public.patients p ON p.id = ts.patient_id
      WHERE ts.tenant_id = $1::uuid`;
    let query = `
      SELECT ts.*, cd.cancer_type, cd.primary_site,
        p.mrn as patient_mrn, p.first_name as patient_first_name,
        p.last_name as patient_last_name, p.display_name as patient_display_name,
        p.gender as patient_gender, p.date_of_birth as patient_date_of_birth,
        p.phone_number as patient_phone_number, p.email as patient_email,
        p.national_id as patient_national_id, p.national_id_type as patient_national_id_type,
        p.nationality as patient_nationality, p.preferred_language as patient_preferred_language` + fromClause;
    const params: unknown[] = [tenantId];
    let paramIdx = 2;
    let filterClause = '';

    if (filters.patientId) {
      filterClause += ` AND ts.patient_id = $${paramIdx++}::uuid`;
      params.push(filters.patientId);
    }
    if (filters.cancerDiagnosisId) {
      filterClause += ` AND ts.cancer_diagnosis_id = $${paramIdx++}::uuid`;
      params.push(filters.cancerDiagnosisId);
    }
    if (filters.stagingType) {
      filterClause += ` AND ts.staging_type = $${paramIdx++}`;
      params.push(filters.stagingType);
    }
    const search = filters.search?.trim();
    if (search) {
      filterClause += ` AND ${ilikeAny(
        ['cd.cancer_type', 'cd.primary_site', 'ts.stage_group', 'ts.staging_system', ...PATIENT_SEARCH_COLUMNS],
        `$${paramIdx++}`,
      )}`;
      params.push(likePattern(search));
    }

    query += filterClause + ` ORDER BY ts.staging_date DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
    const countQuery = `SELECT COUNT(*) as count` + fromClause + filterClause;

    const [rows, total] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(query, ...params, limit, (page - 1) * limit),
      this.prisma.$queryRawUnsafe<[{ count: bigint }]>(countQuery, ...params),
    ]);

    const data = rows.map((row) => {
      const patientDisplay = this.buildPatientDisplay(row);
      const { patient_mrn, patient_first_name, patient_last_name, patient_display_name,
        patient_gender, patient_date_of_birth, patient_phone_number, patient_email,
        patient_national_id, patient_national_id_type, patient_nationality,
        patient_preferred_language, ...rest } = row;
      return { ...rest, patientDisplay };
    });

    return {
      data,
      pagination: { page, limit, total: Number(total[0]?.count ?? 0) },
    };
  }

  async getStaging(id: string) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT ts.*,
              cd.cancer_type, cd.primary_site, cd.primary_site_code,
              cd.laterality, cd.clinical_status, cd.diagnosis_date,
              cd.metastatic_status, cd.icd_code,
              cd.grade AS diagnosis_grade,
              cd.histology_morphology AS diagnosis_histology,
              p.mrn AS patient_mrn, p.display_name AS patient_display_name,
              p.first_name AS patient_first_name, p.last_name AS patient_last_name,
              p.date_of_birth AS patient_date_of_birth, p.gender AS patient_gender,
              p.phone_number AS patient_phone_number
       FROM plugin_oncology.tumor_staging ts
       JOIN plugin_oncology.cancer_diagnoses cd ON ts.cancer_diagnosis_id = cd.id
       LEFT JOIN public.patients p ON p.id = ts.patient_id
       WHERE ts.id = $1::uuid AND ts.tenant_id = $2::uuid`,
      id,
      tenantId,
    );
    if (!results.length) throw new NotFoundException(`Staging '${id}' not found`);
    return results[0];
  }

  /** Validated, coded staging values; a stage that contradicts T/N/M needs an override reason. */
  private codedStaging(input: Record<string, unknown>, cancerType: string, overrideReason: unknown) {
    const { values, errors, conflicts } = checkStaging(input, cancerType);
    if (errors.length) throw new BadRequestException(errors.join('; '));
    const reason = typeof overrideReason === 'string' ? overrideReason.trim() : '';
    if (conflicts.length && !reason) {
      throw new BadRequestException(`${conflicts.join('; ')}. Correct the staging, or give a reason for recording it this way`);
    }
    return { ...values, stageOverrideReason: conflicts.length ? reason : null };
  }

  private stagingEvent(r: Record<string, any>) {
    const label = [
      r.stage_group && `Stage ${r.stage_group}`,
      r.t_category && tnmLabel('T', r.t_category), r.n_category && tnmLabel('N', r.n_category), r.m_category && tnmLabel('M', r.m_category),
    ].filter(Boolean).join(' ');
    return {
      title: `Staged: ${r.staging_system}${label ? ` — ${label}` : ''}`,
      metadata: {
        stagingSystem: r.staging_system, stagingEdition: r.staging_edition, stagingType: r.staging_type, stageGroup: r.stage_group,
        tCategory: r.t_category, nCategory: r.n_category, mCategory: r.m_category,
      },
    };
  }

  async createStaging(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();

    if (!data.cancerDiagnosisId) throw new BadRequestException('cancerDiagnosisId is required');
    if (!data.stagingDate) throw new BadRequestException('stagingDate is required');
    const diag = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, patient_id, cancer_type FROM plugin_oncology.cancer_diagnoses WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      data.cancerDiagnosisId, tenantId,
    );
    if (!diag.length) throw new NotFoundException(`Cancer diagnosis '${data.cancerDiagnosisId}' not found`);
    const coded = this.codedStaging(data, diag[0].cancer_type, data.stageOverrideReason);

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.tumor_staging (
        id, tenant_id, cancer_diagnosis_id, patient_id, encounter_id, provider_id,
        staging_system, staging_edition, staging_type,
        stage_group, t_category, n_category, m_category, stage_override_reason,
        body_site, grade, histology,
        staging_date, status, notes, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
        $6, $7, $8,
        $9, $10, $11, $12, $13,
        $14, $15, $16,
        $17::date, $18, $19, NOW(), NOW()
      ) RETURNING *`,
      tenantId,
      data.cancerDiagnosisId,
      diag[0].patient_id, // always the diagnosis's patient, never client-supplied
      data.encounterId ?? null,
      data.providerId ?? this.getCurrentUserId(),
      coded.stagingSystem,
      coded.stagingEdition,
      data.stagingType ?? 'clinical',
      coded.stageGroup,
      coded.tCategory,
      coded.nCategory,
      coded.mCategory,
      coded.stageOverrideReason,
      data.bodySite ?? null,
      data.grade ?? null,
      data.histology ?? null,
      data.stagingDate,
      data.status ?? 'active',
      data.notes ?? null,
    );
    const r = results[0];
    await this.logTimelineEvent({
      patientId: r.patient_id,
      cancerDiagnosisId: r.cancer_diagnosis_id,
      eventType: 'staging',
      eventDate: r.staging_date ?? r.created_at,
      ...this.stagingEvent(r),
      sourceEntity: 'tumor_staging',
      sourceId: r.id,
      severity: 'info',
    });
    return r;
  }

  async updateStaging(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT ts.*, cd.cancer_type FROM plugin_oncology.tumor_staging ts
       JOIN plugin_oncology.cancer_diagnoses cd ON cd.id = ts.cancer_diagnosis_id
       WHERE ts.id = $1::uuid AND ts.tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Staging record '${id}' not found`);
    const existing = rows[0];

    // Checked only when the staging itself changes, so an older record can still
    // be marked superseded or entered in error without re-staging it.
    const current: Record<string, unknown> = {
      stagingSystem: existing.staging_system, stagingEdition: existing.staging_edition, stageGroup: existing.stage_group,
      tCategory: existing.t_category, nCategory: existing.n_category, mCategory: existing.m_category,
    };
    const blank = (v: unknown) => String(v ?? '').trim();
    const changed = Object.keys(current).some((k) => data[k] !== undefined && blank(data[k]) !== blank(current[k]));
    const staged = Object.fromEntries([...Object.keys(current), 'stageOverrideReason'].map((k) => [k, undefined]));
    const coded = changed
      ? this.codedStaging(
        Object.fromEntries(Object.keys(current).map((k) => [k, data[k] !== undefined ? data[k] : current[k]])),
        existing.cancer_type,
        data.stageOverrideReason !== undefined ? data.stageOverrideReason : existing.stage_override_reason,
      )
      : staged;

    const r = (await this.updateRow('tumor_staging', id, { ...data, ...coded }, {
      stagingSystem: { column: 'staging_system', required: 'Staging system' },
      stagingEdition: { column: 'staging_edition' },
      stagingType: { column: 'staging_type', required: 'Staging type' },
      stageGroup: { column: 'stage_group' },
      tCategory: { column: 't_category' },
      nCategory: { column: 'n_category' },
      mCategory: { column: 'm_category' },
      stageOverrideReason: { column: 'stage_override_reason' },
      bodySite: { column: 'body_site' },
      grade: { column: 'grade' },
      histology: { column: 'histology' },
      stagingDate: { column: 'staging_date', cast: 'date', required: 'Staging date' },
      status: { column: 'status', required: 'Status' },
      notes: { column: 'notes' },
    }))!;
    await this.amendTimelineEvent({ sourceId: r.id, eventType: 'staging', eventDate: r.staging_date, ...this.stagingEvent(r) });
    return r;
  }

  // ============================================
  // Oncology Care Plans
  // ============================================

  async listCarePlans(
    filters: {
      patientId?: string | undefined;
      status?: string | undefined;
      treatmentIntent?: string | undefined;
      cancerDiagnosisId?: string | undefined;
      search?: string | undefined;
    } = {},
    page = 1,
    limit = 20,
  ) {
    const tenantId = this.getTenantId();
    const fromClause = `
      FROM plugin_oncology.oncology_care_plans cp
      JOIN plugin_oncology.cancer_diagnoses cd ON cp.cancer_diagnosis_id = cd.id
      LEFT JOIN public.patients p ON p.id = cp.patient_id
      WHERE cp.tenant_id = $1::uuid`;
    const params: unknown[] = [tenantId];
    let paramIdx = 2;
    let filterClause = '';

    if (filters.patientId) {
      filterClause += ` AND cp.patient_id = $${paramIdx++}::uuid`;
      params.push(filters.patientId);
    }
    if (filters.status) {
      filterClause += ` AND cp.status = $${paramIdx++}`;
      params.push(filters.status);
    }
    if (filters.treatmentIntent) {
      filterClause += ` AND cp.treatment_intent = $${paramIdx++}`;
      params.push(filters.treatmentIntent);
    }
    if (filters.cancerDiagnosisId) {
      filterClause += ` AND cp.cancer_diagnosis_id = $${paramIdx++}::uuid`;
      params.push(filters.cancerDiagnosisId);
    }
    const search = filters.search?.trim();
    if (search) {
      // One bound parameter reused across columns; user input is never interpolated.
      filterClause += ` AND ${ilikeAny(
        ['cp.plan_number', ...PATIENT_SEARCH_COLUMNS, 'cd.cancer_type', 'cd.primary_site', 'cp.notes'],
        `$${paramIdx++}`,
      )}`;
      params.push(likePattern(search));
    }

    const query = `
      SELECT cp.*, cd.cancer_type, cd.primary_site,
             p.mrn AS patient_mrn, p.display_name AS patient_display_name,
             p.first_name AS patient_first_name, p.last_name AS patient_last_name,
             p.date_of_birth AS patient_date_of_birth, p.gender AS patient_gender`
      + fromClause + filterClause
      + ` ORDER BY cp.created_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
    const countQuery = `SELECT COUNT(*) as count` + fromClause + filterClause;

    const [rows, total] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(query, ...params, limit, (page - 1) * limit),
      this.prisma.$queryRawUnsafe<[{ count: bigint }]>(countQuery, ...params),
    ]);
    const data = rows.map((row) => {
      const patientDisplay = this.buildPatientDisplay(row);
      const clean = { ...row };
      for (const k of Object.keys(clean).filter((k) => k.startsWith('patient_') && k !== 'patient_id')) delete clean[k];
      return { ...clean, patientDisplay };
    });
    return { data, pagination: { page, limit, total: Number(total[0]?.count ?? 0) } };
  }

  async getCarePlan(id: string) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT cp.*, cd.cancer_type, cd.primary_site, cd.primary_site_code, cd.laterality,
              cd.clinical_status, cd.diagnosis_date, cd.metastatic_status, cd.icd_code,
              cd.grade AS diagnosis_grade, cd.histology_morphology AS diagnosis_histology,
              p.mrn AS patient_mrn, p.display_name AS patient_display_name,
              p.first_name AS patient_first_name, p.last_name AS patient_last_name,
              p.date_of_birth AS patient_date_of_birth, p.gender AS patient_gender,
              p.phone_number AS patient_phone_number
       FROM plugin_oncology.oncology_care_plans cp
       JOIN plugin_oncology.cancer_diagnoses cd ON cp.cancer_diagnosis_id = cd.id
       LEFT JOIN public.patients p ON p.id = cp.patient_id
       WHERE cp.id = $1::uuid AND cp.tenant_id = $2::uuid`,
      id,
      tenantId,
    );
    if (!results.length) throw new NotFoundException(`Care plan '${id}' not found`);
    const r = results[0];
    const pd = this.buildPatientDisplay(r);
    const clean = { ...r };
    for (const k of Object.keys(clean).filter((k) => k.startsWith('patient_'))) delete clean[k];
    return { ...clean, patientDisplay: pd };
  }

  /** Overall dates follow the modalities; typed dates are used only when no modality has any. */
  private carePlanDates(modalities: unknown, startDate: unknown, endDate: unknown): { startDate: string | null; endDate: string | null } {
    const rows = (Array.isArray(modalities) ? modalities : []).filter((m) => m?.modality && m.status !== 'cancelled');
    for (const m of rows) {
      if (m.startDate && m.endDate && isoDay(m.endDate) < isoDay(m.startDate)) {
        throw new BadRequestException(`${m.modality}: end date is before the start date`);
      }
    }
    const starts = rows.map((m) => isoDay(m.startDate)).filter(Boolean).sort();
    const ends = rows.flatMap((m) => [isoDay(m.startDate), isoDay(m.endDate)]).filter(Boolean).sort();
    const start = starts[0] ?? (isoDay(startDate) || null);
    const end = (rows.some((m) => m.endDate) ? ends.at(-1) : undefined) ?? (isoDay(endDate) || null);
    if (start && end && end < start) throw new BadRequestException('The care plan ends before it starts');
    return { startDate: start, endDate: end };
  }

  async createCarePlan(data: Record<string, unknown>, revision?: { parentPlanId: string; version: number }) {
    const tenantId = this.getTenantId();

    if (!data.cancerDiagnosisId) throw new BadRequestException('cancerDiagnosisId is required');
    if (!data.treatmentIntent) throw new BadRequestException('treatmentIntent is required');
    if (data.status && data.status !== 'draft') {
      throw new BadRequestException('A new care plan is a draft; it becomes active when it is approved');
    }

    const diagExists = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, patient_id FROM plugin_oncology.cancer_diagnoses WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      data.cancerDiagnosisId, tenantId,
    );
    if (!diagExists.length) {
      throw new NotFoundException(`Cancer diagnosis '${data.cancerDiagnosisId}' not found`);
    }
    const dates = this.carePlanDates(data.plannedModalities, data.startDate, data.endDate);
    const planNumber = await this.generatePlanNumber(tenantId);

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.oncology_care_plans (
        id, tenant_id, patient_id, cancer_diagnosis_id, tumor_board_case_id,
        plan_number, version, parent_plan_id,
        treatment_intent, oncology_subspecialty,
        planned_modalities, planned_cycles, cycle_duration_days,
        milestones, follow_up_schedule,
        status, start_date, end_date,
        created_by, notes, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid,
        $5, $6, $7::uuid,
        $8, $9,
        $10::jsonb, $11, $12,
        $13::jsonb, $14::jsonb,
        'draft', $15::date, $16::date,
        $17::uuid, $18, NOW(), NOW()
      ) RETURNING *`,
      tenantId,
      diagExists[0].patient_id, // always the diagnosis's patient, never client-supplied
      data.cancerDiagnosisId,
      data.tumorBoardCaseId ?? null,
      planNumber,
      revision?.version ?? 1,
      revision?.parentPlanId ?? null,
      data.treatmentIntent,
      data.oncologySubspecialty ?? null,
      JSON.stringify(data.plannedModalities ?? []),
      data.plannedCycles ?? null,
      data.cycleDurationDays ?? null,
      JSON.stringify(data.milestones ?? []),
      JSON.stringify(data.followUpSchedule ?? []),
      dates.startDate,
      dates.endDate,
      this.getCurrentUserId(),
      data.notes ?? null,
    );
    const r = results[0];
    await this.logTimelineEvent({
      patientId: r.patient_id,
      cancerDiagnosisId: r.cancer_diagnosis_id,
      eventType: 'care_plan_created',
      eventDate: r.created_at,
      title: `Care Plan Created: ${r.treatment_intent ?? 'Unspecified'}`,
      sourceEntity: 'oncology_care_plan',
      sourceId: r.id,
      metadata: {
        planNumber: r.plan_number,
        treatmentIntent: r.treatment_intent,
        subspecialty: r.oncology_subspecialty,
      },
      severity: 'info',
    });
    return r;
  }

  async updateCarePlan(id: string, data: Record<string, unknown>) {
    const existing = await this.getCarePlan(id);
    const from = existing.status as string;
    const to = (data.status as string) || from;
    const extra: { set?: string[]; params?: unknown[]; where?: string } = {};
    if (to !== from) {
      const reason = this.rule(() => checkCarePlanTransition(from, to, data.statusReason, existing.approved_by));
      extra.params = [to, JSON.stringify([statusChange(from, to, reason, this.getCurrentUserId())]), from];
      extra.set = ['status = $3', 'status_history = status_history || $4::jsonb'];
      extra.where = 'status = $5';
    } else if (['completed', 'cancelled', 'revised'].includes(from)) {
      const other = Object.keys(data).filter((k) => data[k] !== undefined && !['notes', 'status', 'statusReason'].includes(k));
      if (other.length) throw new BadRequestException(`A ${from} care plan can no longer be edited; only its notes can change`);
    }

    const update: Record<string, unknown> = { ...data };
    if (['plannedModalities', 'startDate', 'endDate'].some((k) => data[k] !== undefined)) {
      const modalities = data.plannedModalities !== undefined ? data.plannedModalities : existing.planned_modalities;
      if (!['draft', 'cancelled'].includes(to) && !(Array.isArray(modalities) && modalities.some((m) => m?.modality))) {
        throw new BadRequestException('An approved care plan needs at least one treatment modality');
      }
      Object.assign(update, this.carePlanDates(
        modalities,
        data.startDate !== undefined ? data.startDate : existing.start_date,
        data.endDate !== undefined ? data.endDate : existing.end_date,
      ));
    }
    const r = await this.updateRow('oncology_care_plans', id, update, {
      treatmentIntent: { column: 'treatment_intent', required: 'Treatment intent' },
      oncologySubspecialty: { column: 'oncology_subspecialty' },
      plannedModalities: { column: 'planned_modalities', cast: 'jsonb', required: 'Modalities' },
      plannedCycles: { column: 'planned_cycles' },
      cycleDurationDays: { column: 'cycle_duration_days' },
      milestones: { column: 'milestones', cast: 'jsonb', required: 'Milestones' },
      followUpSchedule: { column: 'follow_up_schedule', cast: 'jsonb', required: 'Follow-up schedule' },
      startDate: { column: 'start_date', cast: 'date' },
      endDate: { column: 'end_date', cast: 'date' },
      notes: { column: 'notes' },
    }, extra);
    if (!r) throw new BadRequestException('Care plan status changed; reload and try again');
    await this.amendTimelineEvent({
      sourceId: r.id, eventType: 'care_plan_created', title: `Care Plan Created: ${r.treatment_intent}`,
      metadata: { planNumber: r.plan_number, treatmentIntent: r.treatment_intent, subspecialty: r.oncology_subspecialty },
    });
    return r;
  }

  /** draft → active. Needs the approve permission and at least one modality; records the approver. */
  async approveCarePlan(id: string) {
    const tenantId = this.getTenantId();
    // The approver is always the signed-in user; it is never taken from the request body.
    const approvedBy = this.getCurrentUserId();
    if (!approvedBy) throw new BadRequestException('A signed-in user is required to approve a care plan');
    const existing = await this.getCarePlan(id);
    if (existing.status !== 'draft') throw new BadRequestException(`Only a draft care plan can be approved (this one is ${existing.status})`);
    if (!Array.isArray(existing.planned_modalities) || !existing.planned_modalities.some((m: any) => m?.modality)) {
      throw new BadRequestException('Add at least one treatment modality before approving the care plan');
    }
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.oncology_care_plans SET
        status = 'active',
        approved_by = $3::uuid,
        approved_at = NOW(),
        status_history = status_history || $4::jsonb,
        updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'draft'
      RETURNING *`,
      id,
      tenantId,
      approvedBy,
      JSON.stringify([statusChange('draft', 'active', 'Approved', approvedBy)]),
    );
    if (!results.length) throw new BadRequestException('Care plan status changed; reload and try again');
    const r = results[0];
    await this.logTimelineEvent({
      patientId: r.patient_id,
      cancerDiagnosisId: r.cancer_diagnosis_id,
      eventType: 'care_plan_approved',
      eventDate: r.approved_at ?? r.updated_at,
      title: `Care Plan Approved: ${r.treatment_intent ?? r.plan_number}`,
      sourceEntity: 'oncology_care_plan',
      sourceId: r.id,
      metadata: { planNumber: r.plan_number, treatmentIntent: r.treatment_intent },
      severity: 'milestone',
    });
    return r;
  }

  async reviseCarePlan(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const existing = await this.getCarePlan(id);
    if (!['draft', 'active', 'on_hold'].includes(existing.status)) {
      throw new BadRequestException(`A ${existing.status} care plan cannot be revised`);
    }
    // Create first: if the new version is rejected the current one stays as it was
    const created = await this.createCarePlan({
      ...data,
      status: undefined,
      cancerDiagnosisId: existing.cancer_diagnosis_id,
      tumorBoardCaseId: data.tumorBoardCaseId ?? existing.tumor_board_case_id,
    }, { parentPlanId: id, version: (existing.version ?? 1) + 1 });
    await this.prisma.$queryRawUnsafe(
      `UPDATE plugin_oncology.oncology_care_plans SET status = 'revised', status_history = status_history || $3::jsonb, updated_at = NOW()
       WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId, JSON.stringify([statusChange(existing.status, 'revised', `Replaced by ${created.plan_number}`, this.getCurrentUserId())]),
    );
    return created;
  }

  private async generatePlanNumber(tenantId: string): Promise<string> {
    const now = new Date();
    const prefix = `OCP-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const result = await this.prisma.$queryRawUnsafe<[{ count: bigint }]>(
      `SELECT COUNT(*) as count FROM plugin_oncology.oncology_care_plans WHERE tenant_id = $1::uuid AND plan_number LIKE $2`,
      tenantId, `${prefix}%`,
    );
    const seq = Number(result[0]?.count ?? 0) + 1;
    return `${prefix}-${String(seq).padStart(5, '0')}`;
  }

  // ============================================
  // Tumor Board
  // ============================================

  async listTumorBoardCases(
    filters: { status?: string | undefined; date?: string | undefined; patientId?: string | undefined; search?: string | undefined } = {},
    page = 1,
    limit = 20,
  ) {
    const tenantId = this.getTenantId();
    const fromClause = `
      FROM plugin_oncology.tumor_board_cases tbc
      JOIN plugin_oncology.cancer_diagnoses cd ON tbc.cancer_diagnosis_id = cd.id
      LEFT JOIN public.patients p ON p.id = tbc.patient_id
      WHERE tbc.tenant_id = $1::uuid`;
    let query = `
      SELECT tbc.*, cd.cancer_type, cd.primary_site,
        p.mrn as patient_mrn, p.first_name as patient_first_name,
        p.last_name as patient_last_name, p.display_name as patient_display_name,
        p.gender as patient_gender, p.date_of_birth as patient_date_of_birth,
        p.phone_number as patient_phone_number, p.email as patient_email,
        p.national_id as patient_national_id, p.national_id_type as patient_national_id_type,
        p.nationality as patient_nationality, p.preferred_language as patient_preferred_language` + fromClause;
    const params: unknown[] = [tenantId];
    let paramIdx = 2;
    let filterClause = '';

    if (filters.status) {
      filterClause += ` AND tbc.status = $${paramIdx++}`;
      params.push(filters.status);
    }
    if (filters.date) {
      filterClause += ` AND tbc.meeting_date = $${paramIdx++}::date`;
      params.push(filters.date);
    }
    if (filters.patientId) {
      filterClause += ` AND tbc.patient_id = $${paramIdx++}::uuid`;
      params.push(filters.patientId);
    }
    const search = filters.search?.trim();
    if (search) {
      filterClause += ` AND ${ilikeAny(
        ['cd.cancer_type', 'cd.primary_site', 'tbc.mdt_recommendation', 'tbc.treatment_intent', ...PATIENT_SEARCH_COLUMNS],
        `$${paramIdx++}`,
      )}`;
      params.push(likePattern(search));
    }

    query += filterClause + ` ORDER BY tbc.meeting_date DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
    const countQuery = `SELECT COUNT(*) as count` + fromClause + filterClause;

    const [rows, total] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(query, ...params, limit, (page - 1) * limit),
      this.prisma.$queryRawUnsafe<[{ count: bigint }]>(countQuery, ...params),
    ]);

    const data = rows.map((row) => {
      const patientDisplay = this.buildPatientDisplay(row);
      const { patient_mrn, patient_first_name, patient_last_name, patient_display_name,
        patient_gender, patient_date_of_birth, patient_phone_number, patient_email,
        patient_national_id, patient_national_id_type, patient_nationality,
        patient_preferred_language, ...rest } = row;
      return { ...rest, patientDisplay };
    });

    return { data, pagination: { page, limit, total: Number(total[0]?.count ?? 0) } };
  }

  async getTumorBoardCase(id: string) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT tbc.*, cd.cancer_type, cd.primary_site, cd.primary_site_code,
              cd.laterality, cd.clinical_status, cd.diagnosis_date,
              cd.metastatic_status, cd.icd_code,
              cd.grade AS diagnosis_grade,
              cd.histology_morphology AS diagnosis_histology,
              p.mrn AS patient_mrn, p.display_name AS patient_display_name,
              p.first_name AS patient_first_name, p.last_name AS patient_last_name,
              p.date_of_birth AS patient_date_of_birth, p.gender AS patient_gender,
              p.phone_number AS patient_phone_number
       FROM plugin_oncology.tumor_board_cases tbc
       JOIN plugin_oncology.cancer_diagnoses cd ON tbc.cancer_diagnosis_id = cd.id
       LEFT JOIN public.patients p ON p.id = tbc.patient_id
       WHERE tbc.id = $1::uuid AND tbc.tenant_id = $2::uuid`,
      id,
      tenantId,
    );
    if (!results.length) throw new NotFoundException(`Tumor board case '${id}' not found`);
    return results[0];
  }

  async createTumorBoardCase(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();

    if (!data.cancerDiagnosisId) throw new BadRequestException('cancerDiagnosisId is required');
    if (!data.meetingDate) throw new BadRequestException('meetingDate is required');
    const status = (data.status as string) || 'scheduled';
    if (!(TUMOR_BOARD_STATUSES as readonly string[]).includes(status)) throw new BadRequestException(`status must be one of ${TUMOR_BOARD_STATUSES.join(', ')}`);
    if (status === 'completed') {
      this.rule(() => assertDecisionComplete({
        treatment_intent: data.treatmentIntent, outcome: data.reviewOutcome, recommendation: data.mdtRecommendation,
      }));
    }

    const diagExists = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, patient_id FROM plugin_oncology.cancer_diagnoses WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      data.cancerDiagnosisId, tenantId,
    );
    if (!diagExists.length) {
      throw new NotFoundException(`Cancer diagnosis '${data.cancerDiagnosisId}' not found`);
    }
    const presentedBy = data.presentedBy ?? this.getCurrentUserId();

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.tumor_board_cases (
        id, tenant_id, patient_id, cancer_diagnosis_id, staging_id,
        meeting_date, presented_by, attendees,
        clinical_summary, imaging_findings, pathology_report, molecular_profile,
        mdt_recommendation, treatment_intent, recommended_pathway,
        treatment_plan, decision, review_outcome,
        follow_up_actions, status, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid,
        $5::date, $6::uuid, $7::jsonb,
        $8, $9, $10, $11,
        $12, $13, $14::jsonb,
        $15::jsonb, $16, $17,
        $18::jsonb, $19, NOW(), NOW()
      ) RETURNING *`,
      tenantId,
      diagExists[0].patient_id, // always the diagnosis's patient, never client-supplied
      data.cancerDiagnosisId,
      data.stagingId ?? null,
      data.meetingDate,
      presentedBy,
      JSON.stringify(data.attendees ?? []),
      data.clinicalSummary ?? null,
      data.imagingFindings ?? null,
      data.pathologyReport ?? null,
      data.molecularProfile ?? null,
      data.mdtRecommendation ?? null,
      data.treatmentIntent ?? null,
      JSON.stringify(data.recommendedPathway ?? []),
      JSON.stringify(data.treatmentPlan ?? {}),
      data.decision ?? null,
      data.reviewOutcome ?? null,
      JSON.stringify(data.followUpActions ?? []),
      status,
    );
    const r = results[0];
    await this.logTimelineEvent({
      patientId: r.patient_id,
      cancerDiagnosisId: r.cancer_diagnosis_id,
      eventType: 'tumor_board',
      eventDate: r.meeting_date ?? r.created_at,
      ...this.tumorBoardEvent(r),
      sourceEntity: 'tumor_board_case',
      sourceId: r.id,
      severity: 'info',
    });
    if (status === 'completed') await this.recordMdtDecision(r);
    return r;
  }

  /** The case is only "presented" once the board has met. */
  private tumorBoardEvent(r: Record<string, any>) {
    const title = { scheduled: 'MDT Scheduled', in_review: 'MDT In Review', deferred: 'MDT Deferred' }[r.status as string] ?? 'MDT Case Presented';
    return { title, metadata: { treatmentIntent: r.treatment_intent, status: r.status } };
  }

  /** One decision event per case; completing it again after a reopen amends that event. */
  private async recordMdtDecision(r: Record<string, any>): Promise<void> {
    const title = `MDT Decision: ${r.treatment_intent}`;
    const metadata = { treatmentIntent: r.treatment_intent, mdtRecommendation: r.mdt_recommendation, reviewOutcome: r.review_outcome };
    const eventDate = r.meeting_date ?? r.updated_at;
    const logged = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT 1 FROM plugin_oncology.cancer_timeline_events
       WHERE tenant_id = $1::uuid AND source_id = $2::uuid AND event_type = 'tumor_board_decision' LIMIT 1`,
      r.tenant_id, r.id,
    );
    if (logged.length) {
      await this.amendTimelineEvent({ sourceId: r.id, eventType: 'tumor_board_decision', title, eventDate, metadata });
      return;
    }
    await this.logTimelineEvent({
      patientId: r.patient_id,
      cancerDiagnosisId: r.cancer_diagnosis_id,
      eventType: 'tumor_board_decision',
      eventDate,
      title,
      sourceEntity: 'tumor_board_case',
      sourceId: r.id,
      metadata,
      severity: 'milestone',
    });
  }

  /** A completed case is locked; `reopenTumorBoardCase` is the only way to change it. */
  async updateTumorBoardCase(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.tumor_board_cases WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Tumor board case '${id}' not found`);
    const existing = rows[0];
    if (existing.status === 'completed') {
      throw new BadRequestException('This case is completed and locked. Reopen it with a reason to make changes');
    }
    const from = existing.status as string;
    const to = (data.status as string) || from;
    if (!(TUMOR_BOARD_STATUSES as readonly string[]).includes(to)) throw new BadRequestException(`status must be one of ${TUMOR_BOARD_STATUSES.join(', ')}`);
    const merged = (key: string, column: string) => (data[key] !== undefined ? data[key] : existing[column]);
    if (to === 'completed') {
      this.rule(() => assertDecisionComplete({
        treatment_intent: merged('treatmentIntent', 'treatment_intent'),
        outcome: merged('reviewOutcome', 'review_outcome'),
        recommendation: merged('mdtRecommendation', 'mdt_recommendation'),
      }));
    }

    const r = await this.updateRow('tumor_board_cases', id, data, {
      meetingDate: { column: 'meeting_date', cast: 'date', required: 'Meeting date' },
      presentedBy: { column: 'presented_by', cast: 'uuid', required: 'Presenter' },
      attendees: { column: 'attendees', cast: 'jsonb', required: 'Attendees' },
      clinicalSummary: { column: 'clinical_summary' },
      imagingFindings: { column: 'imaging_findings' },
      pathologyReport: { column: 'pathology_report' },
      molecularProfile: { column: 'molecular_profile' },
      mdtRecommendation: { column: 'mdt_recommendation' },
      treatmentIntent: { column: 'treatment_intent' },
      recommendedPathway: { column: 'recommended_pathway', cast: 'jsonb', required: 'Recommended pathway' },
      reviewOutcome: { column: 'review_outcome' },
    }, to === from ? { where: `status <> 'completed'` } : {
      params: [to, JSON.stringify([statusChange(from, to, null, this.getCurrentUserId())]), from],
      set: ['status = $3', 'status_history = status_history || $4::jsonb'],
      where: 'status = $5',
    });
    if (!r) throw new BadRequestException('Case status changed; reload and try again');
    await this.amendTimelineEvent({ sourceId: r.id, eventType: 'tumor_board', eventDate: r.meeting_date, ...this.tumorBoardEvent(r) });
    if (to === 'completed') await this.recordMdtDecision(r);
    return r;
  }

  /** completed → in_review, with the reason kept in the status history. */
  async reopenTumorBoardCase(id: string, reason: unknown) {
    const why = this.rule(() => requireReason(reason, 'reopen a completed case'));
    const r = await this.updateRow('tumor_board_cases', id, {}, {}, {
      params: [JSON.stringify([statusChange('completed', 'in_review', why, this.getCurrentUserId())])],
      set: [`status = 'in_review'`, 'status_history = status_history || $3::jsonb'],
      where: `status = 'completed'`,
    });
    if (!r) throw new BadRequestException('Case not found or not completed');
    await this.amendTimelineEvent({ sourceId: r.id, eventType: 'tumor_board', ...this.tumorBoardEvent(r) });
    return r;
  }

  // ============================================
  // Chemo Protocols (Phase 2 — kept for backward compat)
  // ============================================

  /** Active protocols by default; `includeInactive` lists retired ones too (protocol library screen). */
  async listProtocols(
    cancerType?: string,
    page = 1,
    limit = 20,
    options: { search?: string | undefined; includeInactive?: boolean } = {},
  ) {
    const tenantId = this.getTenantId();
    const params: unknown[] = [tenantId];
    let where = `WHERE tenant_id = $1::uuid`;
    if (!options.includeInactive) where += ` AND is_active = true`;
    if (cancerType) {
      params.push(`%${cancerType}%`);
      where += ` AND cancer_type ILIKE $${params.length}`;
    }
    const search = options.search?.trim();
    if (search) {
      params.push(likePattern(search));
      where += ` AND ${ilikeAny(['code', 'name', 'cancer_type'], `$${params.length}`)}`;
    }
    const [results, total] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.chemo_protocols ${where} ORDER BY name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        ...params,
        limit,
        (page - 1) * limit,
      ),
      this.prisma.$queryRawUnsafe<[{ count: bigint }]>(
        `SELECT COUNT(*) as count FROM plugin_oncology.chemo_protocols ${where}`,
        ...params,
      ),
    ]);
    return {
      data: results.map(normalizeProtocolRow),
      pagination: { page, limit, total: Number(total[0]?.count ?? 0) },
    };
  }

  async getProtocol(id: string) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.chemo_protocols WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id,
      tenantId,
    );
    if (!results.length) throw new NotFoundException(`Protocol '${id}' not found`);
    return normalizeProtocolRow(results[0]);
  }

  async createProtocol(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    // v2: phases are the source of truth; legacy columns are derived from them
    const phases = data.phases !== undefined ? parsePhases(data.phases) : null;
    if (phases) Object.assign(data, deriveLegacyColumns(phases));
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.chemo_protocols (
        id, tenant_id, code, name, description, cancer_type, intent,
        regimen, total_cycles, cycle_duration_days, premedications,
        "supportiveCare", emetogenic_risk, dose_formula, lab_prerequisites, hydration,
        is_active, created_at, updated_at, created_by, phases
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2, $3, $4, $5, $6,
        $7::jsonb, $8, $9, $10::jsonb,
        $11::jsonb, $12, $13, $14::jsonb, $15::jsonb,
        $16, NOW(), NOW(), $17::uuid, $18::jsonb
      ) RETURNING *`,
      tenantId,
      data.code,
      data.name,
      data.description ?? null,
      data.cancerType,
      data.intent,
      JSON.stringify(data.regimen ?? []),
      data.totalCycles,
      data.cycleDurationDays,
      JSON.stringify(data.premedications ?? []),
      JSON.stringify(data.supportiveCare ?? []),
      data.emetogenicRisk ?? null,
      data.doseFormula ?? 'bsa',
      JSON.stringify(data.labPrerequisites ?? []),
      JSON.stringify(data.hydration ?? []),
      data.isActive ?? true,
      this.getCurrentUserId(),
      JSON.stringify(phases ?? []),
    );
    return normalizeProtocolRow(results[0]);
  }

  async updateProtocol(id: string, data: Record<string, unknown>) {
    const phases = data.phases !== undefined ? parsePhases(data.phases) : undefined;
    // Regimen columns are derived from phases and are not set directly once phases are sent
    const update = { ...data, ...(phases ? { phases, ...deriveLegacyColumns(phases) } : {}) };
    const r = await this.updateRow('chemo_protocols', id, update, {
      name: { column: 'name', required: 'Name' },
      description: { column: 'description' },
      cancerType: { column: 'cancer_type', required: 'Cancer type' },
      intent: { column: 'intent', required: 'Intent' },
      regimen: { column: 'regimen', cast: 'jsonb', required: 'Regimen' },
      totalCycles: { column: 'total_cycles', required: 'Cycles' },
      cycleDurationDays: { column: 'cycle_duration_days', required: 'Cycle length' },
      premedications: { column: 'premedications', cast: 'jsonb', required: 'Premedications' },
      supportiveCare: { column: '"supportiveCare"', cast: 'jsonb', required: 'Supportive care' },
      emetogenicRisk: { column: 'emetogenic_risk' },
      doseFormula: { column: 'dose_formula', required: 'Dose formula' },
      labPrerequisites: { column: 'lab_prerequisites', cast: 'jsonb', required: 'Lab prerequisites' },
      hydration: { column: 'hydration', cast: 'jsonb', required: 'Hydration' },
      phases: { column: 'phases', cast: 'jsonb', required: 'Phases' },
    });
    if (!r) throw new NotFoundException(`Protocol '${id}' not found`);
    return normalizeProtocolRow(r);
  }

  async deactivateProtocol(id: string) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_protocols SET is_active = false, updated_at = NOW()
       WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
      id, tenantId,
    );
    if (!results.length) throw new NotFoundException(`Protocol '${id}' not found`);
    return results[0];
  }

  // ============================================
  // Chemo Orders
  // ============================================

  async listChemoOrders(
    filters: { patientId?: string; status?: string; date?: string; cancerDiagnosisId?: string; search?: string } = {},
    page = 1,
    limit = 20,
  ) {
    const tenantId = this.getTenantId();
    const baseJoin = `
      SELECT co.*, cp.name as protocol_name, cp.code as protocol_code,
        cd.cancer_type, cd.primary_site,
        p.mrn as patient_mrn, p.first_name as patient_first_name, p.last_name as patient_last_name,
        p.display_name as patient_display_name, p.date_of_birth as patient_date_of_birth,
        p.gender as patient_gender, p.phone_number as patient_phone_number,
        p.email as patient_email, p.national_id as patient_national_id,
        p.national_id_type as patient_national_id_type, p.nationality as patient_nationality,
        p.preferred_language as patient_preferred_language
      FROM plugin_oncology.chemo_orders co
      JOIN plugin_oncology.chemo_protocols cp ON co.protocol_id = cp.id
      LEFT JOIN plugin_oncology.cancer_diagnoses cd ON cd.id = co.cancer_diagnosis_id
      LEFT JOIN public.patients p ON p.id = co.patient_id
      WHERE co.tenant_id = $1::uuid`;
    const params: unknown[] = [tenantId];
    let paramIdx = 2;
    let filterClause = '';

    if (filters.patientId) { filterClause += ` AND co.patient_id = $${paramIdx++}::uuid`; params.push(filters.patientId); }
    if (filters.status) { filterClause += ` AND co.status = $${paramIdx++}`; params.push(filters.status); }
    if (filters.date) { filterClause += ` AND co.scheduled_date = $${paramIdx++}::date`; params.push(filters.date); }
    if (filters.cancerDiagnosisId) { filterClause += ` AND co.cancer_diagnosis_id = $${paramIdx++}::uuid`; params.push(filters.cancerDiagnosisId); }
    const search = filters.search?.trim();
    if (search) {
      filterClause += ` AND ${ilikeAny(['cp.name', 'cp.code', 'cd.cancer_type', ...PATIENT_SEARCH_COLUMNS], `$${paramIdx++}`)}`;
      params.push(likePattern(search));
    }

    const dataQuery = baseJoin + filterClause + ` ORDER BY co.scheduled_date DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
    // Same joins and filters as the data query so the total matches what the list can page through.
    const countQuery = `
      SELECT COUNT(*) as count
      FROM plugin_oncology.chemo_orders co
      JOIN plugin_oncology.chemo_protocols cp ON co.protocol_id = cp.id
      LEFT JOIN plugin_oncology.cancer_diagnoses cd ON cd.id = co.cancer_diagnosis_id
      LEFT JOIN public.patients p ON p.id = co.patient_id
      WHERE co.tenant_id = $1::uuid` + filterClause;

    const [rows, total] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(dataQuery, ...params, limit, (page - 1) * limit),
      this.prisma.$queryRawUnsafe<[{ count: bigint }]>(countQuery, ...params),
    ]);
    const results = rows.map((r) => {
      const pd = this.buildPatientDisplay(r);
      const clean = { ...r };
      for (const k of Object.keys(clean).filter((k) => k.startsWith('patient_'))) delete clean[k];
      return { ...clean, patientDisplay: pd };
    });
    return { data: results, pagination: { page, limit, total: Number(total[0]?.count ?? 0) } };
  }

  async getChemoOrder(id: string) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT co.*, cp.name as protocol_name, cp.code as protocol_code,
        cp.regimen as protocol_regimen, cp.phases as protocol_phases, cp.premedications as protocol_premedications,
        cp.hydration as protocol_hydration, cp.lab_prerequisites as protocol_lab_prerequisites,
        cp.emetogenic_risk as protocol_emetogenic_risk, cp.total_cycles as protocol_total_cycles,
        cp.cycle_duration_days as protocol_cycle_duration_days, cp.dose_formula as protocol_dose_formula,
        cd.cancer_type, cd.primary_site, cd.primary_site_code, cd.laterality,
        cd.clinical_status, cd.diagnosis_date, cd.metastatic_status, cd.icd_code,
        cd.grade AS diagnosis_grade, cd.histology_morphology AS diagnosis_histology,
        p.mrn as patient_mrn, p.first_name as patient_first_name, p.last_name as patient_last_name,
        p.display_name as patient_display_name, p.date_of_birth as patient_date_of_birth,
        p.gender as patient_gender, p.phone_number as patient_phone_number,
        p.email as patient_email, p.national_id as patient_national_id,
        p.national_id_type as patient_national_id_type, p.nationality as patient_nationality,
        p.preferred_language as patient_preferred_language
      FROM plugin_oncology.chemo_orders co
      JOIN plugin_oncology.chemo_protocols cp ON co.protocol_id = cp.id
      LEFT JOIN plugin_oncology.cancer_diagnoses cd ON cd.id = co.cancer_diagnosis_id
      LEFT JOIN public.patients p ON p.id = co.patient_id
      WHERE co.id = $1::uuid AND co.tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!results.length) throw new NotFoundException(`Chemo order '${id}' not found`);
    const r = results[0];
    Object.assign(r, await this.resolveOrderItems(r));
    // Kept for existing readers: the drugs of this cycle and day only
    r.protocol_regimen = (r.items as TreatmentItem[]).filter((i) => i.kind === 'chemo').map((i) => ({
      drug: i.drug, dose: i.levelDose ?? i.protocolDose, unit: i.protocolUnit, route: i.route, day: r.day_number,
      doseFormula: i.doseFormula, infusionDurationMin: i.infusionDurationMin, diluent: i.diluent,
    }));
    const pd = this.buildPatientDisplay(r);
    const clean = { ...r };
    for (const k of Object.keys(clean).filter((k) => k.startsWith('patient_'))) delete clean[k];
    return { ...clean, patientDisplay: pd };
  }

  /** The columns needed to dose an order, with its schedule's protocol snapshot when it came from one. */
  private async getOrderForDosing(id: string, tenantId: string): Promise<Record<string, any>> {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT co.*, tp.protocol_snapshot, tc.dose_level
       FROM plugin_oncology.chemo_orders co
       LEFT JOIN plugin_oncology.treatment_plans tp ON tp.id = co.treatment_plan_id
       LEFT JOIN plugin_oncology.treatment_cycles tc ON tc.treatment_plan_id = co.treatment_plan_id AND tc.cycle_number = co.cycle_number
       WHERE co.id = $1::uuid AND co.tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Chemo order '${id}' not found`);
    return rows[0];
  }

  private orderMeasures(row: Record<string, any>): PatientMeasures {
    const m: PatientMeasures = {
      heightCm: num(row.height), weightKg: num(row.weight), bsa: num(row.bsa), creatinineClearance: num(row.creatinine_clearance),
    };
    return { ...m, bsa: resolveBsa(m) };
  }

  /** Doses an order from its protocol (the schedule's snapshot when it came from a schedule). */
  private doseOrder(
    snapshot: ProtocolSnapshot, cycle: number, day: number, measures: PatientMeasures, doseLevel: number, adjustments: unknown,
  ): { items: TreatmentItem[]; doseAdjustments: ReturnType<typeof parseDoseAdjustments> } {
    return this.rule(() => {
      const base = buildOrderItems(snapshot, cycle, day, measures, doseLevel);
      const manual = parseDoseAdjustments(adjustments, base);
      return { items: applyDoseAdjustments(base, manual), doseAdjustments: [...doseAdjustmentsFor(base), ...manual] };
    });
  }

  /**
   * An order's items. Orders saved before items were stored get them calculated
   * on the fly, flagged so the screen can say so.
   */
  private async resolveOrderItems(row: Record<string, any>): Promise<{ items: TreatmentItem[]; items_recalculated: boolean; items_error?: string }> {
    if (Array.isArray(row.items) && row.items.length) return { items: row.items, items_recalculated: false };
    try {
      const full = 'protocol_snapshot' in row ? row : await this.getOrderForDosing(row.id, row.tenant_id);
      const snapshot = full.protocol_snapshot ?? snapshotOf(await this.getProtocol(full.protocol_id));
      const { items } = this.doseOrder(
        snapshot, full.cycle_number, full.day_number, this.orderMeasures(full), full.dose_level ?? 0, full.dose_adjustments,
      );
      return { items, items_recalculated: true };
    } catch (err) {
      if (!(err instanceof BadRequestException)) throw err;
      return { items: [], items_recalculated: true, items_error: err.message };
    }
  }

  /** Blocks submit/approve when a drug on the order has no calculated dose. */
  private assertOrderDosed(items: TreatmentItem[], error?: string): void {
    if (error) throw new BadRequestException(error);
    const undosed = undosedItems(items);
    if (undosed.length) throw new BadRequestException(`Doses are not calculated — ${undosed.join('; ')}`);
  }

  private async assertOrderPlanActive(orderId: string, tenantId: string): Promise<void> {
    const rows = await this.prisma.$queryRawUnsafe<{ status: string }[]>(
      `SELECT tp.status FROM plugin_oncology.chemo_orders co
       JOIN plugin_oncology.treatment_plans tp ON tp.id = co.treatment_plan_id
       WHERE co.id = $1::uuid AND co.tenant_id = $2::uuid`,
      orderId, tenantId,
    );
    if (rows.length && rows[0]!.status !== 'active') {
      throw new BadRequestException(`The treatment schedule is ${rows[0]!.status.replace('_', ' ')}; its orders cannot move forward`);
    }
  }

  /** Records a chemo order step on the patient's timeline. */
  async logOrderEvent(
    order: Record<string, any>, eventType: string, label: string,
    opts: { eventDate: Date | string; severity: 'milestone' | 'info' | 'warning'; metadata?: Record<string, unknown> },
  ): Promise<void> {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COALESCE(tp.protocol_snapshot->>'name', cp.name) AS name, COALESCE(tp.protocol_snapshot->>'code', cp.code) AS code,
              COALESCE((SELECT COUNT(*)::int FROM plugin_oncology.treatment_cycles c WHERE c.treatment_plan_id = tp.id HAVING COUNT(*) > 0), cp.total_cycles) AS total_cycles
       FROM plugin_oncology.chemo_protocols cp
       LEFT JOIN plugin_oncology.treatment_plans tp ON tp.id = $2::uuid
       WHERE cp.id = $1::uuid`,
      order.protocol_id, order.treatment_plan_id ?? null,
    );
    const p = rows[0] ?? {};
    await this.logTimelineEvent({
      patientId: order.patient_id,
      cancerDiagnosisId: order.cancer_diagnosis_id ?? null,
      eventType,
      eventDate: opts.eventDate,
      title: `${label}: ${p.code ?? p.name ?? 'Protocol'} C${order.cycle_number}D${order.day_number}`,
      sourceEntity: 'chemo_order',
      sourceId: order.id,
      metadata: {
        protocol: p.name ?? p.code ?? null, protocolId: order.protocol_id, protocolTotalCycles: p.total_cycles ?? null,
        treatmentPlanId: order.treatment_plan_id ?? null,
        cycleNumber: order.cycle_number, dayNumber: order.day_number, ...opts.metadata,
      },
      severity: opts.severity,
    });
  }

  private parseOrderTiming(data: Record<string, unknown>) {
    if (!data.protocolId) throw new BadRequestException('protocolId is required');
    const cycleNumber = Number(data.cycleNumber);
    const dayNumber = Number(data.dayNumber);
    if (!Number.isInteger(cycleNumber) || cycleNumber < 1) throw new BadRequestException('cycleNumber must be a positive integer');
    if (!Number.isInteger(dayNumber) || dayNumber < 1) throw new BadRequestException('dayNumber must be a positive integer');
    return { cycleNumber, dayNumber };
  }

  /** What an order would contain — the New Order screen shows this instead of calculating doses itself. */
  async previewChemoOrder(data: Record<string, unknown>) {
    const { cycleNumber, dayNumber } = this.parseOrderTiming(data);
    const measures = this.orderMeasures({ ...data, creatinine_clearance: data.creatinineClearance });
    const protocol = await this.getProtocol(data.protocolId as string);
    const { items } = this.doseOrder(snapshotOf(protocol), cycleNumber, dayNumber, measures, 0, data.doseAdjustments);
    return { items, bsa: measures.bsa, problems: undosedItems(items) };
  }

  /**
   * `schedule` is set only by the treatment schedule (never from a request body):
   * doses then come from the schedule's protocol snapshot, which stays valid even
   * if the protocol has since been retired.
   */
  async createChemoOrder(
    data: Record<string, unknown>,
    schedule?: { treatmentPlanId: string; snapshot: ProtocolSnapshot; doseLevel: number },
  ) {
    const tenantId = this.getTenantId();

    // Derive patientId from cancerDiagnosis if not provided
    let patientId = data.patientId as string | undefined;
    if (!patientId && data.cancerDiagnosisId) {
      const diag = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT patient_id FROM plugin_oncology.cancer_diagnoses WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        data.cancerDiagnosisId, tenantId,
      );
      if (diag.length) patientId = diag[0].patient_id;
    }
    if (!patientId) throw new BadRequestException('patientId or cancerDiagnosisId is required');

    // The ordering provider is always the signed-in user (never client-supplied), so the
    // approve step can enforce that a different clinician signs off.
    const orderingProvider = this.getCurrentUserId();
    if (!orderingProvider) throw new BadRequestException('A signed-in user is required to create a chemo order');
    const initialStatus = this.rule(() => resolveInitialStatus(data.status));

    const { cycleNumber, dayNumber } = this.parseOrderTiming(data);
    if (!data.scheduledDate) throw new BadRequestException('scheduledDate is required');
    let snapshot = schedule?.snapshot;
    if (!snapshot) {
      const protocol = await this.getProtocol(data.protocolId as string);
      if (!protocol.is_active) throw new BadRequestException('Chemo protocol is inactive; choose an active protocol');
      snapshot = snapshotOf(protocol);
    }
    const measures = this.orderMeasures({ ...data, creatinine_clearance: data.creatinineClearance });
    const { items, doseAdjustments } = this.doseOrder(snapshot, cycleNumber, dayNumber, measures, schedule?.doseLevel ?? 0, data.doseAdjustments);
    if (initialStatus !== 'draft') this.assertOrderDosed(items);

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.chemo_orders (
        id, tenant_id, patient_id, encounter_id, protocol_id, ordering_provider,
        cancer_diagnosis_id, oncology_care_plan_id, treatment_plan_id,
        cycle_number, day_number, scheduled_date,
        bsa, weight, height, creatinine_clearance,
        hepatic_adjustment_grade, renal_adjustment_grade,
        dose_adjustments, pre_chemo_checklist, items,
        status, notes, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
        $6::uuid, $7::uuid, $8::uuid,
        $9, $10, $11::date,
        $12::numeric, $13::numeric, $14::numeric, $15::numeric,
        $16, $17,
        $18::jsonb, $19::jsonb, $20::jsonb,
        $21, $22, NOW(), NOW()
      ) RETURNING *`,
      tenantId,
      patientId,
      data.encounterId ?? null,
      data.protocolId,
      orderingProvider,
      data.cancerDiagnosisId ?? null,
      data.oncologyCarePlanId ?? null,
      schedule?.treatmentPlanId ?? null,
      cycleNumber,
      dayNumber,
      data.scheduledDate,
      measures.bsa ?? null,
      measures.weightKg ?? null,
      measures.heightCm ?? null,
      measures.creatinineClearance ?? null,
      data.hepaticAdjustmentGrade ?? null,
      data.renalAdjustmentGrade ?? null,
      JSON.stringify(doseAdjustments),
      JSON.stringify(data.preChemoChecklist ?? {}),
      JSON.stringify(items),
      initialStatus,
      data.notes ?? null,
    );
    const r = results[0];
    await this.logOrderEvent(r, 'chemo_ordered', 'Chemo Ordered', {
      eventDate: r.scheduled_date ?? r.created_at, severity: 'info', metadata: { scheduledDate: r.scheduled_date },
    });
    return r;
  }

  /**
   * Draft and pending orders only. Changing measurements, cycle, day or dose
   * adjustments recalculates the doses, and the dose and BSA checks must be redone.
   */
  async updateChemoOrder(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const existing = await this.getOrderForDosing(id, tenantId);
    this.rule(() => assertCanEdit(existing as ChemoOrderSnapshot));

    const sent = (k: string) => data[k] !== undefined;
    const cycle = sent('cycleNumber') ? Number(data.cycleNumber) : existing.cycle_number;
    const day = sent('dayNumber') ? Number(data.dayNumber) : existing.day_number;
    const timingChanged = cycle !== existing.cycle_number || day !== existing.day_number;
    if (timingChanged) {
      if (existing.treatment_plan_id) throw new BadRequestException('Cycle and day of a scheduled order are set by its treatment schedule');
      this.parseOrderTiming({ protocolId: existing.protocol_id, cycleNumber: cycle, dayNumber: day });
    }
    if (existing.treatment_plan_id && sent('scheduledDate') && isoDay(data.scheduledDate) !== isoDay(existing.scheduled_date)) {
      throw new BadRequestException('The date of a scheduled order is set by its treatment schedule; delay the cycle there');
    }

    const update: Record<string, unknown> = { ...data };
    const measured = ['bsa', 'weight', 'height', 'creatinineClearance'].some(sent);
    if (timingChanged || measured || sent('doseAdjustments')) {
      const measures = this.orderMeasures({
        height: sent('height') ? data.height : existing.height,
        weight: sent('weight') ? data.weight : existing.weight,
        // New height or weight without a BSA: work it out again
        bsa: sent('bsa') ? data.bsa : sent('height') || sent('weight') ? null : existing.bsa,
        creatinine_clearance: sent('creatinineClearance') ? data.creatinineClearance : existing.creatinine_clearance,
      });
      const snapshot = existing.protocol_snapshot ?? snapshotOf(await this.getProtocol(existing.protocol_id));
      const dosed = this.doseOrder(
        snapshot, cycle, day, measures, existing.dose_level ?? 0,
        sent('doseAdjustments') ? data.doseAdjustments : existing.dose_adjustments,
      );
      if (existing.status !== 'draft') this.assertOrderDosed(dosed.items);
      update.bsa = measures.bsa;
      update.items = dosed.items;
      update.doseAdjustments = dosed.doseAdjustments;
      update.preChemoChecklist = {
        ...(existing.pre_chemo_checklist ?? {}), bsaVerified: false, doseVerified: false,
        ...((data.preChemoChecklist as Record<string, unknown>) ?? {}),
      };
    }

    const r = await this.updateRow('chemo_orders', id, update, {
      scheduledDate: { column: 'scheduled_date', cast: 'date', required: 'Scheduled date' },
      cycleNumber: { column: 'cycle_number', required: 'Cycle' },
      dayNumber: { column: 'day_number', required: 'Day' },
      bsa: { column: 'bsa', cast: 'numeric' },
      weight: { column: 'weight', cast: 'numeric' },
      height: { column: 'height', cast: 'numeric' },
      creatinineClearance: { column: 'creatinine_clearance', cast: 'numeric' },
      hepaticAdjustmentGrade: { column: 'hepatic_adjustment_grade' },
      renalAdjustmentGrade: { column: 'renal_adjustment_grade' },
      doseAdjustments: { column: 'dose_adjustments', cast: 'jsonb', required: 'Dose adjustments' },
      preChemoChecklist: { column: 'pre_chemo_checklist', cast: 'jsonb', required: 'Checklist' },
      items: { column: 'items', cast: 'jsonb', required: 'Items' },
      notes: { column: 'notes' },
    }, { where: `status IN ('draft','pending')` });
    if (!r) throw new BadRequestException('Order status changed; reload and try again');
    return r;
  }

  /** Re-doses an unapproved (or held) order after its schedule's measurements or dose level changed. */
  async redoseScheduledOrder(id: string, snapshot: ProtocolSnapshot, measures: PatientMeasures, doseLevel: number): Promise<void> {
    const order = await this.getOrderForDosing(id, this.getTenantId());
    const { items, doseAdjustments } = this.doseOrder(snapshot, order.cycle_number, order.day_number, measures, doseLevel, order.dose_adjustments);
    await this.updateRow('chemo_orders', id, {
      bsa: measures.bsa, weight: measures.weightKg, height: measures.heightCm, creatinineClearance: measures.creatinineClearance, items, doseAdjustments,
      preChemoChecklist: { ...(order.pre_chemo_checklist ?? {}), bsaVerified: false, doseVerified: false },
    }, {
      bsa: { column: 'bsa', cast: 'numeric' },
      weight: { column: 'weight', cast: 'numeric' },
      height: { column: 'height', cast: 'numeric' },
      creatinineClearance: { column: 'creatinine_clearance', cast: 'numeric' },
      items: { column: 'items', cast: 'jsonb' },
      doseAdjustments: { column: 'dose_adjustments', cast: 'jsonb' },
      preChemoChecklist: { column: 'pre_chemo_checklist', cast: 'jsonb' },
    }, { where: `status IN ('draft','pending','held')` });
  }

  /** draft → pending: hands a draft order over for approval. */
  async submitChemoOrder(id: string) {
    const tenantId = this.getTenantId();
    const existing = await this.getOrderForDosing(id, tenantId);
    this.rule(() => assertCanSubmit(existing as ChemoOrderSnapshot));
    await this.assertOrderPlanActive(id, tenantId);
    const { items, items_error } = await this.resolveOrderItems(existing);
    this.assertOrderDosed(items, items_error);
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_orders SET status = 'pending', items = $3::jsonb, updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'draft' AND ${PLAN_ACTIVE_SQL} RETURNING *`,
      id, tenantId, JSON.stringify(items),
    );
    if (!results.length) throw new BadRequestException('Order status changed; reload and try again');
    return results[0];
  }

  async approveChemoOrder(id: string) {
    const tenantId = this.getTenantId();
    const existing = await this.getOrderForDosing(id, tenantId);
    const approver = this.rule(() => assertCanApprove(existing as ChemoOrderSnapshot, this.getCurrentUserId()));
    await this.assertOrderPlanActive(id, tenantId);
    // The approved doses are fixed on the order from here on
    const { items, items_error } = await this.resolveOrderItems(existing);
    this.assertOrderDosed(items, items_error);

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_orders SET
        status = 'approved', approved_by = $3::uuid, approved_at = NOW(), items = $4::jsonb, updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'pending'
        AND date_trunc('milliseconds', updated_at) = $5::timestamptz AND ${PLAN_ACTIVE_SQL}
      RETURNING *`,
      id, tenantId, approver, JSON.stringify(items), existing.updated_at,
    );
    if (!results.length) throw new BadRequestException('The order was changed while you were approving it; reload and review it again');
    const r = results[0];
    await this.logOrderEvent(r, 'chemo_approved', 'Chemo Approved', { eventDate: r.approved_at ?? r.updated_at, severity: 'info' });
    return r;
  }

  async verifyChemoOrder(id: string, secondVerifiedBy?: string, nurseVerificationChecklist?: Record<string, unknown>, drugPreparationDetails?: unknown[]) {
    const tenantId = this.getTenantId();
    const existing = await this.getOrderForDosing(id, tenantId);
    const requireDualSign = await this.settings.requireDualSign(tenantId);
    const { verifier, secondVerifier } = this.rule(() =>
      assertCanVerify(existing as ChemoOrderSnapshot, this.getCurrentUserId(), secondVerifiedBy, requireDualSign),
    );
    await this.assertOrderPlanActive(id, tenantId);
    const { items } = await this.resolveOrderItems(existing);
    this.rule(() => assertPreparationComplete(orderedDrugs(items), drugPreparationDetails, new Date().toISOString().slice(0, 10)));

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_orders SET
        status = 'verified', verified_by = $3::uuid, verified_at = NOW(),
        second_verified_by = $4::uuid,
        nurse_verification_checklist = $5::jsonb,
        drug_preparation_details = $6::jsonb,
        updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'approved' AND ${PLAN_ACTIVE_SQL} RETURNING *`,
      id, tenantId, verifier, secondVerifier,
      JSON.stringify(nurseVerificationChecklist ?? {}),
      JSON.stringify(drugPreparationDetails ?? []),
    );
    if (!results.length) throw new BadRequestException('Order status changed; reload and try again');
    return results[0];
  }

  async updateAdministrationProgress(id: string, data: Record<string, unknown>) {
    const r = await this.updateRow('chemo_orders', id, data, {
      administrationDetails: { column: 'administration_details', cast: 'jsonb', required: 'Administration record' },
      adverseReactions: { column: 'adverse_reactions', cast: 'jsonb', required: 'Adverse reactions' },
    }, { where: `status = 'in_progress'` });
    if (!r) {
      await this.getOrderSnapshot(id, this.getTenantId()); // 404 when it does not exist
      throw new BadRequestException('Order must be in progress to update administration');
    }
    return r;
  }

  async startAdministration(id: string) {
    const tenantId = this.getTenantId();
    const existing = await this.getOrderForDosing(id, tenantId);
    const requireDualSign = await this.settings.requireDualSign(tenantId);
    const administrator = this.rule(() => assertCanStart(existing as ChemoOrderSnapshot, this.getCurrentUserId(), requireDualSign));
    await this.assertOrderPlanActive(id, tenantId);
    // One row per ordered drug from the start, so the tracker is the same after a reload
    const { items } = await this.resolveOrderItems(existing);
    const rows = orderedDrugs(items).map((d) => ({
      drug: d.drug, sequence: d.sequence, plannedDose: d.calculatedDose ?? null, doseUnit: d.calculatedUnit ?? null,
    }));

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_orders SET
        status = 'in_progress', administered_at = NOW(), administered_by = $3::uuid, updated_at = NOW(),
        administration_details = CASE WHEN jsonb_array_length(administration_details) = 0 THEN $5::jsonb ELSE administration_details END
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = $4 AND ${PLAN_ACTIVE_SQL} RETURNING *`,
      id, tenantId, administrator, existing.status, JSON.stringify(rows),
    );
    if (!results.length) throw new BadRequestException('Order status changed; reload and try again');
    const r = results[0];
    await this.logOrderEvent(r, 'chemo_started', 'Chemo Started', {
      eventDate: r.administered_at ?? r.updated_at, severity: 'milestone', metadata: { bsa: num(r.bsa) },
    });
    return r;
  }

  /** Closes the treatment day. Every ordered drug must be given, or stopped with a reason. */
  async completeAdministration(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const existing = await this.getOrderForDosing(id, tenantId);
    if (existing.status !== 'in_progress') throw new BadRequestException('Order must be in progress to complete');
    const administration = data.administrationDetails ?? existing.administration_details;
    const { items } = await this.resolveOrderItems(existing);
    this.rule(() => assertAdministrationComplete(orderedDrugs(items), administration));

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_orders SET
        status = 'completed',
        administration_details = $3::jsonb,
        adverse_reactions = $4::jsonb,
        notes = COALESCE($5, notes),
        updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'in_progress' RETURNING *`,
      id, tenantId,
      JSON.stringify(administration ?? []),
      JSON.stringify(data.adverseReactions ?? existing.adverse_reactions ?? []),
      data.notes ?? null,
    );
    if (!results.length) throw new BadRequestException('Order status changed; reload and try again');
    const r = results[0];
    await this.syncTreatmentDay(r.id, 'given');
    await this.logOrderEvent(r, 'chemo_completed', 'Chemo Completed', { eventDate: r.updated_at, severity: 'milestone' });
    return r;
  }

  async holdChemoOrder(id: string, reasonGiven: unknown) {
    const tenantId = this.getTenantId();
    const reason = this.rule(() => requireReason(reasonGiven, 'put an order on hold'));
    const existing = await this.getOrderSnapshot(id, tenantId);
    this.rule(() => assertCanHold(existing));
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_orders SET
        status = 'held',
        notes = CONCAT(COALESCE(notes, ''), $3),
        updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = $4 RETURNING *`,
      id, tenantId,
      `\n[HELD] ${reason}`,
      existing.status,
    );
    if (!results.length) throw new BadRequestException('Order status changed; reload and try again');
    const r = results[0];
    await this.syncTreatmentDay(r.id, 'held');
    await this.logOrderEvent(r, 'chemo_held', 'Chemo Held', { eventDate: r.updated_at, severity: 'warning', metadata: { reason } });
    return r;
  }

  async cancelChemoOrder(id: string, reasonGiven: unknown) {
    const tenantId = this.getTenantId();
    const reason = this.rule(() => requireReason(reasonGiven, 'cancel an order'));
    const existing = await this.getOrderSnapshot(id, tenantId);
    this.rule(() => assertCanCancel(existing));
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_orders SET
        status = 'cancelled',
        notes = CONCAT(COALESCE(notes, ''), $3),
        updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = $4 RETURNING *`,
      id, tenantId,
      `\n[CANCELLED] ${reason}`,
      existing.status,
    );
    if (!results.length) throw new BadRequestException('Order status changed; reload and try again');
    const r = results[0];
    await this.syncTreatmentDay(r.id, 'cancelled');
    await this.logOrderEvent(r, 'chemo_cancelled', 'Chemo Cancelled', { eventDate: r.updated_at, severity: 'warning', metadata: { reason } });
    return r;
  }

  /**
   * held → pending. Earlier approval and verification are cleared because whatever caused
   * the hold (labs, patient condition) means the order must be signed off again.
   */
  async resumeChemoOrder(id: string, reasonGiven: unknown) {
    const tenantId = this.getTenantId();
    const reason = this.rule(() => requireReason(reasonGiven, 'resume an order'));
    const existing = await this.getOrderSnapshot(id, tenantId);
    this.rule(() => assertCanResume(existing));
    await this.assertOrderPlanActive(id, tenantId);
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.chemo_orders SET
        status = 'pending',
        approved_by = NULL, approved_at = NULL,
        verified_by = NULL, verified_at = NULL, second_verified_by = NULL,
        administered_by = NULL, administered_at = NULL,
        notes = CONCAT(COALESCE(notes, ''), $3),
        updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'held' AND ${PLAN_ACTIVE_SQL} RETURNING *`,
      id, tenantId,
      `\n[RESUMED] ${reason}`,
    );
    if (!results.length) throw new BadRequestException('Order status changed; reload and try again');
    const r = results[0];
    await this.syncTreatmentDay(r.id, 'ordered');
    await this.logOrderEvent(r, 'chemo_resumed', 'Chemo Resumed', { eventDate: r.updated_at, severity: 'info', metadata: { reason } });
    return r;
  }

  // ============================================================
  // Catalog: Cancer Types
  // ============================================================

  async listCancerTypes(
    filters: { search?: string | undefined; active?: string | undefined } = {},
    page = 1,
    limit = 50,
  ) {
    const tenantId = this.getTenantId();
    const offset = (page - 1) * limit;
    const conditions: string[] = ['tenant_id = $1::uuid'];
    const params: unknown[] = [tenantId];

    if (filters.active !== undefined) {
      params.push(filters.active === 'false' ? false : true);
      conditions.push(`active = $${params.length}`);
    }
    if (filters.search) {
      params.push(`%${filters.search}%`);
      conditions.push(`(name ILIKE $${params.length} OR code ILIKE $${params.length})`);
    }

    const where = conditions.join(' AND ');
    const [rows, countRows] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.oncology_cancer_type_master
         WHERE ${where} ORDER BY name ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        ...params, limit, offset,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT COUNT(*)::int AS total FROM plugin_oncology.oncology_cancer_type_master WHERE ${where}`,
        ...params,
      ),
    ]);
    return { data: rows, total: countRows[0]?.total ?? 0, page, limit };
  }

  async getCancerType(id: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.oncology_cancer_type_master
       WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Cancer type '${id}' not found`);
    return rows[0];
  }

  async createCancerType(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.oncology_cancer_type_master
         (id, tenant_id, code, name, category, description, active, created_at, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2, $3, $4, $5, $6, NOW(), NOW())
       RETURNING *`,
      tenantId,
      data.code,
      data.name,
      data.category ?? null,
      data.description ?? null,
      data.active ?? true,
    );
    return results[0];
  }

  async updateCancerType(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.oncology_cancer_type_master SET
        name        = COALESCE($3, name),
        category    = COALESCE($4, category),
        description = COALESCE($5, description),
        active      = COALESCE($6, active),
        updated_at  = NOW()
       WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
      id, tenantId,
      data.name ?? null,
      data.category ?? null,
      data.description ?? null,
      data.active ?? null,
    );
    if (!results.length) throw new NotFoundException(`Cancer type '${id}' not found`);
    return results[0];
  }

  // ============================================================
  // Catalog: Primary Sites
  // ============================================================

  async listPrimarySites(
    filters: { search?: string | undefined; bodySystem?: string | undefined; active?: string | undefined } = {},
    page = 1,
    limit = 50,
  ) {
    const tenantId = this.getTenantId();
    const offset = (page - 1) * limit;
    const conditions: string[] = ['tenant_id = $1::uuid'];
    const params: unknown[] = [tenantId];

    if (filters.active !== undefined) {
      params.push(filters.active === 'false' ? false : true);
      conditions.push(`active = $${params.length}`);
    }
    if (filters.bodySystem) {
      params.push(filters.bodySystem);
      conditions.push(`body_system = $${params.length}`);
    }
    if (filters.search) {
      params.push(`%${filters.search}%`);
      conditions.push(`(icdo_site_name ILIKE $${params.length} OR icdo_site_code ILIKE $${params.length})`);
    }

    const where = conditions.join(' AND ');
    const [rows, countRows] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.oncology_primary_site_master
         WHERE ${where} ORDER BY icdo_site_name ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        ...params, limit, offset,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT COUNT(*)::int AS total FROM plugin_oncology.oncology_primary_site_master WHERE ${where}`,
        ...params,
      ),
    ]);
    return { data: rows, total: countRows[0]?.total ?? 0, page, limit };
  }

  async getPrimarySite(id: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.oncology_primary_site_master
       WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Primary site '${id}' not found`);
    return rows[0];
  }

  async createPrimarySite(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.oncology_primary_site_master
         (id, tenant_id, icdo_site_code, icdo_site_name, body_system, laterality_applicable, mapping_type, active, created_at, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2, $3, $4, $5, $6, $7, NOW(), NOW())
       RETURNING *`,
      tenantId,
      data.icdoSiteCode,
      data.icdoSiteName,
      data.bodySystem ?? null,
      data.lateralityApplicable ?? false,
      data.mappingType ?? null,
      data.active ?? true,
    );
    return results[0];
  }

  async updatePrimarySite(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.oncology_primary_site_master SET
        icdo_site_name       = COALESCE($3, icdo_site_name),
        body_system          = COALESCE($4, body_system),
        laterality_applicable = COALESCE($5, laterality_applicable),
        mapping_type         = COALESCE($6, mapping_type),
        active               = COALESCE($7, active),
        updated_at           = NOW()
       WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
      id, tenantId,
      data.icdoSiteName ?? null,
      data.bodySystem ?? null,
      data.lateralityApplicable ?? null,
      data.mappingType ?? null,
      data.active ?? null,
    );
    if (!results.length) throw new NotFoundException(`Primary site '${id}' not found`);
    return results[0];
  }

  // ============================================================
  // Catalog: Cancer Type ↔ Primary Site Mappings
  // ============================================================

  async listSiteMappings(
    filters: { cancerTypeId?: string | undefined; primarySiteId?: string | undefined; active?: string | undefined } = {},
    page = 1,
    limit = 100,
  ) {
    const tenantId = this.getTenantId();
    const offset = (page - 1) * limit;
    const conditions: string[] = ['m.tenant_id = $1::uuid'];
    const params: unknown[] = [tenantId];

    if (filters.active !== undefined) {
      params.push(filters.active === 'false' ? false : true);
      conditions.push(`m.active = $${params.length}`);
    }
    if (filters.cancerTypeId) {
      params.push(filters.cancerTypeId);
      conditions.push(`m.cancer_type_id = $${params.length}::uuid`);
    }
    if (filters.primarySiteId) {
      params.push(filters.primarySiteId);
      conditions.push(`m.primary_site_id = $${params.length}::uuid`);
    }

    const where = conditions.join(' AND ');
    const [rows, countRows] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT m.*,
                ct.code AS cancer_type_code, ct.name AS cancer_type_name,
                ps.icdo_site_code, ps.icdo_site_name
         FROM plugin_oncology.oncology_cancer_type_site_mapping m
         JOIN plugin_oncology.oncology_cancer_type_master ct ON ct.id = m.cancer_type_id
         JOIN plugin_oncology.oncology_primary_site_master ps ON ps.id = m.primary_site_id
         WHERE ${where}
         ORDER BY ct.name ASC, ps.icdo_site_name ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        ...params, limit, offset,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT COUNT(*)::int AS total
         FROM plugin_oncology.oncology_cancer_type_site_mapping m
         WHERE ${where}`,
        ...params,
      ),
    ]);
    return { data: rows, total: countRows[0]?.total ?? 0, page, limit };
  }

  async createSiteMapping(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.oncology_cancer_type_site_mapping
         (id, tenant_id, cancer_type_id, primary_site_id, is_default, active, created_at, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4, $5, NOW(), NOW())
       RETURNING *`,
      tenantId,
      data.cancerTypeId,
      data.primarySiteId,
      data.isDefault ?? false,
      data.active ?? true,
    );
    return results[0];
  }

  async updateSiteMapping(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.oncology_cancer_type_site_mapping SET
        is_default = COALESCE($3, is_default),
        active     = COALESCE($4, active),
        updated_at = NOW()
       WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
      id, tenantId,
      data.isDefault ?? null,
      data.active ?? null,
    );
    if (!results.length) throw new NotFoundException(`Site mapping '${id}' not found`);
    return results[0];
  }

  async deleteSiteMapping(id: string) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `DELETE FROM plugin_oncology.oncology_cancer_type_site_mapping
       WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING id`,
      id, tenantId,
    );
    if (!results.length) throw new NotFoundException(`Site mapping '${id}' not found`);
    return { deleted: true, id };
  }

  // ============================================================
  // Catalog: Histologies
  // ============================================================

  async listHistologies(
    filters: { search?: string | undefined; behaviorCode?: string | undefined; active?: string | undefined } = {},
    page = 1,
    limit = 50,
  ) {
    const tenantId = this.getTenantId();
    const offset = (page - 1) * limit;
    const conditions: string[] = ['tenant_id = $1::uuid'];
    const params: unknown[] = [tenantId];

    if (filters.active !== undefined) {
      params.push(filters.active === 'false' ? false : true);
      conditions.push(`active = $${params.length}`);
    }
    if (filters.behaviorCode) {
      params.push(filters.behaviorCode);
      conditions.push(`behavior_code = $${params.length}`);
    }
    if (filters.search) {
      params.push(`%${filters.search}%`);
      conditions.push(`(morphology_name ILIKE $${params.length} OR morphology_code ILIKE $${params.length})`);
    }

    const where = conditions.join(' AND ');
    const [rows, countRows] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.oncology_histology_master
         WHERE ${where} ORDER BY morphology_name ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        ...params, limit, offset,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT COUNT(*)::int AS total FROM plugin_oncology.oncology_histology_master WHERE ${where}`,
        ...params,
      ),
    ]);
    return { data: rows, total: countRows[0]?.total ?? 0, page, limit };
  }

  async getHistology(id: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.oncology_histology_master
       WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Histology '${id}' not found`);
    return rows[0];
  }

  async createHistology(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.oncology_histology_master
         (id, tenant_id, morphology_code, morphology_name, behavior_code, behavior_name, description, active, created_at, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2, $3, $4, $5, $6, $7, NOW(), NOW())
       RETURNING *`,
      tenantId,
      data.morphologyCode,
      data.morphologyName,
      data.behaviorCode ?? null,
      data.behaviorName ?? null,
      data.description ?? null,
      data.active ?? true,
    );
    return results[0];
  }

  async updateHistology(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.oncology_histology_master SET
        morphology_name = COALESCE($3, morphology_name),
        behavior_code   = COALESCE($4, behavior_code),
        behavior_name   = COALESCE($5, behavior_name),
        description     = COALESCE($6, description),
        active          = COALESCE($7, active),
        updated_at      = NOW()
       WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
      id, tenantId,
      data.morphologyName ?? null,
      data.behaviorCode ?? null,
      data.behaviorName ?? null,
      data.description ?? null,
      data.active ?? null,
    );
    if (!results.length) throw new NotFoundException(`Histology '${id}' not found`);
    return results[0];
  }

  // ============================================================
  // Radiation Oncology — Prescriptions
  // ============================================================

  async listRadiationPrescriptions(
    filters: { patientId?: string; status?: string; search?: string } = {},
    page = 1,
    limit = 20,
  ) {
    const tenantId = this.getTenantId();
    let where = `WHERE rp.tenant_id = $1::uuid`;
    const params: unknown[] = [tenantId];
    let idx = 2;

    if (filters.patientId) {
      where += ` AND rp.patient_id = $${idx++}::uuid`;
      params.push(filters.patientId);
    }
    if (filters.status) {
      where += ` AND rp.status = $${idx++}`;
      params.push(filters.status);
    }
    const search = filters.search?.trim();
    if (search) {
      where += ` AND ${ilikeAny(['rp.prescription_number', ...PATIENT_SEARCH_COLUMNS], `$${idx++}`)}`;
      params.push(likePattern(search));
    }

    const countQuery = `SELECT COUNT(*) as count FROM plugin_oncology.radiation_prescriptions rp
      LEFT JOIN public.patients p ON p.id = rp.patient_id ${where}`;
    const dataQuery = `
      SELECT rp.*,
        (SELECT COUNT(*)::int FROM plugin_oncology.radiation_fractions f
           JOIN plugin_oncology.radiation_treatment_plans tp ON tp.id = f.treatment_plan_id
          WHERE tp.prescription_id = rp.id AND f.status = 'DELIVERED') as delivered_fractions,
        p.mrn as patient_mrn, p.first_name as patient_first_name,
        p.last_name as patient_last_name, p.display_name as patient_display_name,
        p.gender as patient_gender, p.date_of_birth as patient_date_of_birth,
        p.phone_number as patient_phone_number, p.email as patient_email
      FROM plugin_oncology.radiation_prescriptions rp
      LEFT JOIN public.patients p ON p.id = rp.patient_id
      ${where}
      ORDER BY rp.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, (page - 1) * limit);

    const [rows, total] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(dataQuery, ...params),
      this.prisma.$queryRawUnsafe<[{ count: bigint }]>(countQuery, ...params.slice(0, -2)),
    ]);

    const data = rows.map((row) => {
      const patientDisplay = this.buildPatientDisplay(row);
      const { patient_mrn, patient_first_name, patient_last_name, patient_display_name,
        patient_gender, patient_date_of_birth, patient_phone_number, patient_email, ...rest } = row;
      return { ...rest, patientDisplay };
    });

    return { data, pagination: { page, limit, total: Number(total[0]?.count ?? 0) } };
  }

  async getRadiationPrescription(id: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT rp.*,
        cd.cancer_type, cd.primary_site, cd.primary_site_code,
        cd.clinical_status, cd.diagnosis_date, cd.metastatic_status, cd.icd_code,
        cd.grade AS diagnosis_grade, cd.histology_morphology AS diagnosis_histology,
        cd.laterality AS diagnosis_laterality,
        (SELECT s.icdo_site_name FROM plugin_oncology.oncology_primary_site_master s
         WHERE s.id = rp.treatment_site_id AND s.tenant_id = rp.tenant_id) AS treatment_site_name,
        p.mrn as patient_mrn, p.first_name as patient_first_name,
        p.last_name as patient_last_name, p.display_name as patient_display_name,
        p.gender as patient_gender, p.date_of_birth as patient_date_of_birth,
        p.phone_number as patient_phone_number,
        (SELECT json_agg(s ORDER BY s.simulation_date)
         FROM plugin_oncology.radiation_simulations s WHERE s.prescription_id = rp.id) as simulations,
        (SELECT json_agg(tp ORDER BY tp.created_at)
         FROM plugin_oncology.radiation_treatment_plans tp WHERE tp.prescription_id = rp.id) as treatment_plans,
        (SELECT json_agg(r ORDER BY r.review_date)
         FROM plugin_oncology.radiation_on_treatment_reviews r WHERE r.prescription_id = rp.id) as reviews,
        (SELECT row_to_json(cs) FROM plugin_oncology.radiation_completion_summaries cs
         WHERE cs.prescription_id = rp.id LIMIT 1) as completion_summary
      FROM plugin_oncology.radiation_prescriptions rp
      LEFT JOIN plugin_oncology.cancer_diagnoses cd ON cd.id = rp.cancer_profile_id
      LEFT JOIN public.patients p ON p.id = rp.patient_id
      WHERE rp.id = $1::uuid AND rp.tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Radiation prescription '${id}' not found`);
    const row = rows[0];
    const pd = this.buildPatientDisplay(row);
    const { patient_mrn, patient_first_name, patient_last_name, patient_display_name,
      patient_gender, patient_date_of_birth, patient_phone_number, ...rest } = row;
    return { ...rest, patientDisplay: pd };
  }

  /**
   * Checks a whole prescription and works out its end date. Site and diagnosis
   * are mandatory, laterality too when the site is paired.
   */
  private async checkRadiationPrescription(tenantId: string, rx: {
    cancerProfileId?: unknown; treatmentIntent?: unknown; treatmentSiteId?: unknown; laterality?: unknown; modality?: unknown;
    technique?: unknown; totalDoseGy?: unknown; dosePerFractionGy?: unknown; plannedFractions?: unknown; plannedStartDate?: unknown;
    schedulePattern?: unknown;
  }): Promise<{ pattern: SchedulePattern; plannedEndDate: string }> {
    const errors: string[] = [];
    if (!rx.cancerProfileId) errors.push('Cancer diagnosis is required');
    if (!rx.treatmentIntent) errors.push('Treatment intent is required');
    if (!rx.modality) errors.push('Modality is required');
    if (rx.modality && rx.technique && !techniqueFits(String(rx.modality), String(rx.technique))) {
      errors.push(`${rx.technique} cannot be given with ${rx.modality}`);
    }
    if (!rx.treatmentSiteId) errors.push('Treatment site is required');
    else {
      const site = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT icdo_site_name, laterality_applicable FROM plugin_oncology.oncology_primary_site_master WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        rx.treatmentSiteId, tenantId,
      );
      if (!site.length) errors.push('Treatment site not found');
      else if (site[0].laterality_applicable && (!rx.laterality || rx.laterality === 'not_applicable')) {
        errors.push(`Laterality is required for ${site[0].icdo_site_name}`);
      }
    }
    const total = num(rx.totalDoseGy) ?? 0;
    const perFraction = num(rx.dosePerFractionGy) ?? 0;
    const fractions = num(rx.plannedFractions) ?? 0;
    if (!(total > 0)) errors.push('Total dose must be more than 0');
    if (!(perFraction > 0)) errors.push('Dose per fraction must be more than 0');
    if (!Number.isInteger(fractions) || fractions < 1 || fractions > 100) errors.push('Number of fractions must be a whole number from 1 to 100');
    else if (total > 0 && perFraction > 0) {
      const mismatch = doseMismatch(total, perFraction, fractions);
      if (mismatch) errors.push(mismatch);
    }
    const start = isoDay(rx.plannedStartDate);
    if (!isIsoDate(start)) errors.push('Planned start date is required');
    const { value: pattern, errors: patternErrors } = parsePattern(rx.schedulePattern);
    errors.push(...patternErrors);
    if (errors.length) throw new BadRequestException(errors.join('; '));
    const end = plannedEndDate(start, fractions, pattern);
    if (!end) throw new BadRequestException('The treatment pattern leaves no dates for the fractions');
    return { pattern, plannedEndDate: end };
  }

  async createRadiationPrescription(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    // The prescriber is always the signed-in user, so approval can require someone else
    const prescriber = this.getCurrentUserId();
    if (!prescriber) throw new BadRequestException('A signed-in user is required to prescribe radiation');
    if (data.status && data.status !== 'DRAFT') throw new BadRequestException('A new prescription is a draft; it must then be approved');
    const { pattern, plannedEndDate: endDate } = await this.checkRadiationPrescription(tenantId, data);

    const diag = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT patient_id FROM plugin_oncology.cancer_diagnoses WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      data.cancerProfileId, tenantId,
    );
    if (!diag.length) throw new NotFoundException(`Cancer diagnosis '${String(data.cancerProfileId)}' not found`);
    const patientId = diag[0].patient_id as string;
    if (data.patientId && data.patientId !== patientId) throw new BadRequestException('The diagnosis belongs to a different patient');
    if (data.encounterId) {
      const enc = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT 1 FROM public.encounters WHERE id = $1::uuid AND patient_id = $2::uuid AND tenant_id = $3::uuid`,
        data.encounterId, patientId, tenantId,
      );
      if (!enc.length) throw new BadRequestException('encounterId is not an encounter of this patient');
    }

    const now = new Date();
    const prefix = `RT-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-`;
    const r = await this.prisma.$transaction(async (tx) => {
      // Serialises numbering per tenant so two prescriptions never share a number
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, `radiation_prescription_number:${tenantId}`);
      const rows = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO plugin_oncology.radiation_prescriptions (
          id, tenant_id, patient_id, encounter_id, cancer_profile_id,
          prescription_number, treatment_intent, treatment_site_id, laterality,
          modality, technique, total_dose_gy, dose_per_fraction_gy, planned_fractions,
          concurrent_chemo, planned_start_date, planned_end_date, schedule_pattern,
          prescription_notes, prescribed_by, prescribed_at, status,
          created_at, updated_at
        ) VALUES (
          gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid,
          $5 || LPAD((SELECT COALESCE(MAX(SUBSTRING(prescription_number FROM '[0-9]+$')::int), 0) + 1
                      FROM plugin_oncology.radiation_prescriptions
                      WHERE tenant_id = $1::uuid AND prescription_number ~ ('^' || $5 || '[0-9]+$'))::text, 5, '0'),
          $6, $7::uuid, $8,
          $9, $10, $11::numeric, $12::numeric, $13::int,
          $14, $15::date, $16::date, $17::jsonb,
          $18, $19::uuid, NOW(), 'DRAFT',
          NOW(), NOW()
        ) RETURNING *`,
        tenantId,
        patientId,
        data.encounterId || null,
        data.cancerProfileId,
        prefix,
        data.treatmentIntent,
        data.treatmentSiteId,
        data.laterality || null,
        data.modality,
        data.technique || null,
        num(data.totalDoseGy),
        num(data.dosePerFractionGy),
        num(data.plannedFractions),
        data.concurrentChemo ?? false,
        isoDay(data.plannedStartDate),
        endDate,
        JSON.stringify(pattern),
        data.prescriptionNotes || null,
        prescriber,
      );
      return rows[0];
    });
    await this.logTimelineEvent({
      patientId: r.patient_id,
      cancerDiagnosisId: r.cancer_profile_id ?? null,
      eventType: 'radiation_prescribed',
      eventDate: r.created_at,
      ...this.radiationPrescribedEvent(r),
      sourceEntity: 'radiation_prescription',
      sourceId: r.id,
      severity: 'info',
    });
    return r;
  }

  private radiationPrescribedEvent(r: Record<string, any>) {
    return {
      title: `Radiation Prescribed: ${num(r.total_dose_gy)} Gy / ${r.planned_fractions} fx`,
      metadata: {
        prescriptionNumber: r.prescription_number, totalDoseGy: num(r.total_dose_gy), plannedFractions: r.planned_fractions,
        modality: r.modality, technique: r.technique, treatmentIntent: r.treatment_intent,
      },
    };
  }

  /** A draft can be edited freely. Afterwards only the notes can change, or the prescription be cancelled with a reason. */
  async updateRadiationPrescription(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const existing = await this.getRadiationPrescription(id);
    const from = existing.status as string;
    if (data.status !== undefined && data.status !== from) {
      if (data.status !== 'CANCELLED') throw new BadRequestException('Status changes go through approve, activate and complete');
      if (['COMPLETED', 'CANCELLED'].includes(from)) throw new BadRequestException(`A ${from.toLowerCase()} prescription cannot be cancelled`);
      const reason = this.rule(() => requireReason(data.statusReason, 'cancel a prescription'));
      const r = await this.updateRow('radiation_prescriptions', id, {}, {}, {
        params: [`\n[CANCELLED] ${reason}`, from],
        set: [`status = 'CANCELLED'`, `prescription_notes = CONCAT(COALESCE(prescription_notes, ''), $3::text)`],
        where: 'status = $4',
      });
      if (!r) throw new BadRequestException('Prescription status changed; reload and try again');
      return r;
    }

    const sent = (k: string) => data[k] !== undefined;
    const fields: [string, string][] = [
      ['cancerProfileId', 'cancer_profile_id'], ['treatmentIntent', 'treatment_intent'], ['treatmentSiteId', 'treatment_site_id'],
      ['laterality', 'laterality'], ['modality', 'modality'], ['technique', 'technique'], ['totalDoseGy', 'total_dose_gy'],
      ['dosePerFractionGy', 'dose_per_fraction_gy'], ['plannedFractions', 'planned_fractions'],
      ['plannedStartDate', 'planned_start_date'], ['schedulePattern', 'schedule_pattern'],
    ];
    const clinical = [...fields.map(([k]) => k), 'concurrentChemo'].filter(sent);
    if (from !== 'DRAFT' && clinical.length) {
      throw new BadRequestException(`An ${from.toLowerCase()} prescription cannot be edited; cancel it and prescribe again`);
    }
    const update: Record<string, unknown> = { ...data, status: undefined };
    if (clinical.length) {
      const merged = Object.fromEntries(fields.map(([k, col]) => [k, sent(k) ? data[k] : existing[col]]));
      const checked = await this.checkRadiationPrescription(tenantId, merged);
      update.schedulePattern = checked.pattern;
      update.plannedEndDate = checked.plannedEndDate;
      if (sent('cancerProfileId')) {
        const diag = await this.prisma.$queryRawUnsafe<any[]>(
          `SELECT 1 FROM plugin_oncology.cancer_diagnoses WHERE id = $1::uuid AND tenant_id = $2::uuid AND patient_id = $3::uuid`,
          data.cancerProfileId, tenantId, existing.patient_id,
        );
        if (!diag.length) throw new BadRequestException('The diagnosis belongs to a different patient');
      }
    }
    const r = await this.updateRow('radiation_prescriptions', id, update, {
      cancerProfileId: { column: 'cancer_profile_id', cast: 'uuid' },
      treatmentIntent: { column: 'treatment_intent' },
      treatmentSiteId: { column: 'treatment_site_id', cast: 'uuid' },
      laterality: { column: 'laterality' },
      modality: { column: 'modality' },
      technique: { column: 'technique' },
      totalDoseGy: { column: 'total_dose_gy', cast: 'numeric' },
      dosePerFractionGy: { column: 'dose_per_fraction_gy', cast: 'numeric' },
      plannedFractions: { column: 'planned_fractions', cast: 'int' },
      concurrentChemo: { column: 'concurrent_chemo', required: 'Concurrent chemotherapy' },
      plannedStartDate: { column: 'planned_start_date', cast: 'date' },
      ...(clinical.length ? { plannedEndDate: { column: 'planned_end_date', cast: 'date' } } : {}),
      schedulePattern: { column: 'schedule_pattern', cast: 'jsonb', required: 'Treatment pattern' },
      prescriptionNotes: { column: 'prescription_notes' },
    }, { params: [from], where: 'status = $3' });
    if (!r) throw new BadRequestException('Prescription status changed; reload and try again');
    if (clinical.length) await this.amendTimelineEvent({ sourceId: r.id, eventType: 'radiation_prescribed', ...this.radiationPrescribedEvent(r) });
    return r;
  }

  /** DRAFT → APPROVED, by someone other than the prescriber. */
  async approveRadiationPrescription(id: string) {
    const tenantId = this.getTenantId();
    const userId = this.getCurrentUserId();
    if (!userId) throw new BadRequestException('A signed-in user is required to approve a prescription');
    const rx = await this.getRadiationPrescription(id);
    if (rx.status !== 'DRAFT') throw new BadRequestException(`Only a draft prescription can be approved (this one is ${String(rx.status).toLowerCase()})`);
    if (rx.prescribed_by && rx.prescribed_by.toLowerCase() === userId.toLowerCase()) {
      throw new BadRequestException('The prescriber cannot approve their own prescription; a second clinician must approve it');
    }
    // Drafts saved before these checks existed may be incomplete
    await this.checkRadiationPrescription(tenantId, {
      cancerProfileId: rx.cancer_profile_id, treatmentIntent: rx.treatment_intent, treatmentSiteId: rx.treatment_site_id,
      laterality: rx.laterality, modality: rx.modality, technique: rx.technique, totalDoseGy: rx.total_dose_gy,
      dosePerFractionGy: rx.dose_per_fraction_gy, plannedFractions: rx.planned_fractions,
      plannedStartDate: rx.planned_start_date, schedulePattern: rx.schedule_pattern,
    });
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.radiation_prescriptions SET
        status = 'APPROVED', approved_by = $3::uuid, approved_at = NOW(), updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'DRAFT'
        AND date_trunc('milliseconds', updated_at) = $4::timestamptz RETURNING *`,
      id, tenantId, userId, rx.updated_at,
    );
    if (!results.length) throw new BadRequestException('The prescription was changed while you were approving it; reload and review it again');
    return results[0];
  }

  /** What is still missing before treatment can start; empty when ready. */
  private async radiationActivationGaps(rx: Record<string, any>, tenantId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT
         (SELECT COUNT(*)::int FROM plugin_oncology.radiation_simulations s
           WHERE s.prescription_id = $1::uuid AND s.tenant_id = $2::uuid AND s.status = 'COMPLETED') AS simulations,
         (SELECT COUNT(*)::int FROM plugin_oncology.radiation_treatment_plans tp
           WHERE tp.prescription_id = $1::uuid AND tp.tenant_id = $2::uuid AND tp.planning_status = 'APPROVED' AND tp.status = 'ACTIVE') AS plans,
         (SELECT COUNT(*)::int FROM plugin_oncology.radiation_fractions f
           JOIN plugin_oncology.radiation_treatment_plans tp ON tp.id = f.treatment_plan_id
           WHERE tp.prescription_id = $1::uuid AND tp.tenant_id = $2::uuid AND tp.planning_status = 'APPROVED' AND tp.status = 'ACTIVE'
             AND f.status NOT IN ('MISSED','CANCELLED')) AS fractions`,
      rx.id, tenantId,
    );
    const c = rows[0];
    return [
      !c.simulations && 'a completed simulation',
      !c.plans && 'an approved treatment plan',
      c.fractions < (rx.planned_fractions ?? 1) && `all ${rx.planned_fractions ?? ''} fractions on the approved plan (${c.fractions} scheduled)`,
    ].filter(Boolean) as string[];
  }

  async activateRadiationPrescription(id: string) {
    const tenantId = this.getTenantId();
    const rx = await this.getRadiationPrescription(id);
    if (rx.status !== 'APPROVED') throw new BadRequestException(`Only an approved prescription can be activated (this one is ${String(rx.status).toLowerCase()})`);
    const gaps = await this.radiationActivationGaps(rx, tenantId);
    if (gaps.length) throw new BadRequestException(`Before treatment can start this prescription needs ${gaps.join(', ')}`);
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.radiation_prescriptions SET
        status = 'ACTIVE', updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'APPROVED' RETURNING *`,
      id, tenantId,
    );
    if (!results.length) throw new BadRequestException('Prescription status changed; reload and try again');
    // "Radiation Started" goes on the timeline with the first delivered fraction
    return results[0];
  }

  /** The prescription, for adding planning records to it. */
  private async openRadiationPrescription(id: unknown): Promise<Record<string, any>> {
    if (!id) throw new BadRequestException('prescriptionId is required');
    const rx = await this.getRadiationPrescription(id as string);
    if (['COMPLETED', 'CANCELLED'].includes(rx.status)) throw new BadRequestException(`The prescription is ${String(rx.status).toLowerCase()}`);
    return rx;
  }

  // ============================================================
  // Radiation Oncology — Simulations
  // ============================================================

  async listRadiationSimulations(prescriptionId: string, page = 1, limit = 20) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.radiation_simulations
       WHERE prescription_id = $1::uuid AND tenant_id = $2::uuid
       ORDER BY simulation_date DESC LIMIT $3 OFFSET $4`,
      prescriptionId, tenantId, limit, (page - 1) * limit,
    );
    return { data: rows };
  }

  async getRadiationSimulation(id: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT s.*,
        (SELECT json_agg(tp ORDER BY tp.created_at)
         FROM plugin_oncology.radiation_treatment_plans tp WHERE tp.simulation_id = s.id) as treatment_plans
       FROM plugin_oncology.radiation_simulations s
       WHERE s.id = $1::uuid AND s.tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Radiation simulation '${id}' not found`);
    return rows[0];
  }

  async createRadiationSimulation(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const userId = this.getCurrentUserId();
    const rx = await this.openRadiationPrescription(data.prescriptionId);
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.radiation_simulations (
        id, tenant_id, prescription_id, simulation_date, patient_position,
        immobilization_device, contrast_used, scan_region, setup_reference,
        tattoo_marking_done, simulation_notes, performed_by, status,
        created_at, updated_at
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2::uuid, $3::timestamptz, $4,
        $5, $6, $7, $8,
        $9, $10, $11::uuid, $12,
        NOW(), NOW()
      ) RETURNING *`,
      tenantId,
      data.prescriptionId,
      data.simulationDate ?? null,
      data.patientPosition ?? null,
      data.immobilizationDevice ?? null,
      data.contrastUsed ?? false,
      data.scanRegion ?? null,
      data.setupReference ?? null,
      data.tattooMarkingDone ?? false,
      data.simulationNotes ?? null,
      (data.performedBy as string) || userId,
      data.status ?? 'COMPLETED',
    );
    const r = results[0];
    await this.logTimelineEvent({
      patientId: rx.patient_id,
      cancerDiagnosisId: rx.cancer_profile_id ?? null,
      eventType: 'simulation',
      eventDate: r.simulation_date ?? r.created_at,
      title: `CT Simulation Performed${r.scan_region ? `: ${r.scan_region}` : ''}`,
      sourceEntity: 'radiation_prescription',
      sourceId: r.prescription_id,
      metadata: {
        patientPosition: r.patient_position,
        immobilizationDevice: r.immobilization_device,
        contrastUsed: r.contrast_used,
        scanRegion: r.scan_region,
        tattooMarkingDone: r.tattoo_marking_done,
      },
      severity: 'info',
    });
    return r;
  }

  async updateRadiationSimulation(id: string, data: Record<string, unknown>) {
    const r = await this.updateRow('radiation_simulations', id, data, {
      simulationDate: { column: 'simulation_date', cast: 'timestamptz' },
      patientPosition: { column: 'patient_position' },
      immobilizationDevice: { column: 'immobilization_device' },
      contrastUsed: { column: 'contrast_used', required: 'Contrast used' },
      scanRegion: { column: 'scan_region' },
      setupReference: { column: 'setup_reference' },
      tattooMarkingDone: { column: 'tattoo_marking_done', required: 'Tattoo marking' },
      simulationNotes: { column: 'simulation_notes' },
      status: { column: 'status', required: 'Status' },
    });
    if (!r) throw new NotFoundException(`Radiation simulation '${id}' not found`);
    return r;
  }

  // ============================================================
  // Radiation Oncology — Treatment Plans
  // ============================================================

  async listRadiationPlans(filters: { prescriptionId?: string; status?: string } = {}, page = 1, limit = 20) {
    const tenantId = this.getTenantId();
    let where = `WHERE tp.tenant_id = $1::uuid`;
    const params: unknown[] = [tenantId];
    let idx = 2;

    if (filters.prescriptionId) {
      where += ` AND tp.prescription_id = $${idx++}::uuid`;
      params.push(filters.prescriptionId);
    }
    if (filters.status) {
      where += ` AND tp.status = $${idx++}`;
      params.push(filters.status);
    }

    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT tp.*, rp.patient_id, rp.total_dose_gy, rp.planned_fractions
       FROM plugin_oncology.radiation_treatment_plans tp
       JOIN plugin_oncology.radiation_prescriptions rp ON rp.id = tp.prescription_id
       ${where} ORDER BY tp.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`,
      ...params, limit, (page - 1) * limit,
    );
    return { data: rows };
  }

  async getRadiationPlan(id: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT tp.*,
        (SELECT json_agg(f ORDER BY f.fraction_number)
         FROM plugin_oncology.radiation_fractions f WHERE f.treatment_plan_id = tp.id) as fractions,
        row_to_json(rp.*) as prescription
       FROM plugin_oncology.radiation_treatment_plans tp
       JOIN plugin_oncology.radiation_prescriptions rp ON rp.id = tp.prescription_id
       WHERE tp.id = $1::uuid AND tp.tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Radiation treatment plan '${id}' not found`);
    return rows[0];
  }

  /** Approval goes through approveRadiationPlan; a request body can never set it. */
  private assertPlanningStatus(value: unknown): void {
    if (value === 'APPROVED') throw new BadRequestException('A plan is approved with the approve action, not by setting its status');
  }

  async createRadiationPlan(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const userId = this.getCurrentUserId();
    await this.openRadiationPrescription(data.prescriptionId);
    this.assertPlanningStatus(data.planningStatus);
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.radiation_treatment_plans (
        id, tenant_id, prescription_id, simulation_id,
        external_plan_reference, planning_system, planning_status,
        planner_id, physicist_id, radiation_oncologist_id,
        contouring_completed, physics_qa_completed,
        treatment_machine, plan_notes, status,
        created_at, updated_at
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid,
        $4, $5, $6,
        $7::uuid, $8::uuid, $9::uuid,
        $10, $11,
        $12, $13, $14,
        NOW(), NOW()
      ) RETURNING *`,
      tenantId,
      data.prescriptionId,
      data.simulationId ?? null,
      data.externalPlanReference ?? null,
      data.planningSystem ?? null,
      data.planningStatus ?? 'NOT_STARTED',
      (data.plannerId as string) || userId,
      data.physicistId ?? null,
      data.radiationOncologistId ?? null,
      data.contouringCompleted ?? false,
      data.physicsQaCompleted ?? false,
      data.treatmentMachine ?? null,
      data.planNotes ?? null,
      data.status ?? 'ACTIVE',
    );
    return results[0];
  }

  async updateRadiationPlan(id: string, data: Record<string, unknown>) {
    const existing = await this.getRadiationPlan(id);
    if (data.planningStatus !== existing.planning_status) this.assertPlanningStatus(data.planningStatus);
    if (existing.planning_status === 'APPROVED') {
      const locked = Object.keys(data).filter((k) => data[k] !== undefined && !['treatmentMachine', 'planNotes', 'planningStatus'].includes(k));
      if (locked.length || (data.planningStatus !== undefined && data.planningStatus !== 'APPROVED')) {
        throw new BadRequestException('An approved plan is locked; only its machine and notes can change');
      }
    }
    const r = await this.updateRow('radiation_treatment_plans', id, data, {
      simulationId: { column: 'simulation_id', cast: 'uuid' },
      externalPlanReference: { column: 'external_plan_reference' },
      planningSystem: { column: 'planning_system' },
      planningStatus: { column: 'planning_status', required: 'Planning status' },
      plannerId: { column: 'planner_id', cast: 'uuid' },
      physicistId: { column: 'physicist_id', cast: 'uuid' },
      radiationOncologistId: { column: 'radiation_oncologist_id', cast: 'uuid' },
      contouringCompleted: { column: 'contouring_completed', required: 'Contouring' },
      physicsQaCompleted: { column: 'physics_qa_completed', required: 'Physics QA' },
      treatmentMachine: { column: 'treatment_machine' },
      planNotes: { column: 'plan_notes' },
      status: { column: 'status', required: 'Status' },
    });
    return r!;
  }

  async approveRadiationPlan(id: string) {
    const tenantId = this.getTenantId();
    const userId = this.getCurrentUserId();
    if (!userId) throw new BadRequestException('A signed-in user is required to approve a plan');
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.radiation_treatment_plans SET
        planning_status = 'APPROVED', approved_by = $3::uuid, approved_at = NOW(), updated_at = NOW()
      WHERE id = $1::uuid AND tenant_id = $2::uuid AND planning_status != 'APPROVED' RETURNING *`,
      id, tenantId, userId,
    );
    if (!results.length) throw new BadRequestException('Plan not found or already approved');
    return results[0];
  }

  // ============================================================
  // Radiation Oncology — Fractions
  // ============================================================

  async listRadiationFractions(planId: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.radiation_fractions
       WHERE treatment_plan_id = $1::uuid AND tenant_id = $2::uuid
       ORDER BY fraction_number`,
      planId, tenantId,
    );
    return { data: rows };
  }

  /** Fractions that count towards the prescription (not missed or cancelled), over all its plans. */
  private async radiationCourse(db: Pick<PrismaService, '$queryRawUnsafe'>, prescriptionId: string, tenantId: string) {
    return db.$queryRawUnsafe<any[]>(
      `SELECT f.* FROM plugin_oncology.radiation_fractions f
       JOIN plugin_oncology.radiation_treatment_plans tp ON tp.id = f.treatment_plan_id
       WHERE tp.prescription_id = $1::uuid AND f.tenant_id = $2::uuid AND f.status NOT IN ('MISSED','CANCELLED')
       ORDER BY f.planned_date NULLS LAST, f.fraction_number`,
      prescriptionId, tenantId,
    );
  }

  /** Keeps the prescription's end date on its last fraction. Returns the new date. */
  private async refreshRadiationEndDate(db: Pick<PrismaService, '$queryRawUnsafe'>, prescriptionId: string, tenantId: string): Promise<string | null> {
    const rows = await db.$queryRawUnsafe<any[]>(
      `UPDATE plugin_oncology.radiation_prescriptions SET
         planned_end_date = COALESCE((
           SELECT MAX(f.planned_date) FROM plugin_oncology.radiation_fractions f
           JOIN plugin_oncology.radiation_treatment_plans tp ON tp.id = f.treatment_plan_id
           WHERE tp.prescription_id = $1::uuid AND f.status NOT IN ('MISSED','CANCELLED')), planned_end_date),
         updated_at = NOW()
       WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING planned_end_date`,
      prescriptionId, tenantId,
    );
    return rows[0]?.planned_end_date ? isoDay(rows[0].planned_end_date) : null;
  }

  /**
   * Schedules the fractions the prescription still needs. Count and dose come from
   * the prescription; a request that says otherwise is rejected.
   */
  async bulkCreateFractions(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const plan = await this.getRadiationPlan(data.treatmentPlanId as string);
    const rx = await this.openRadiationPrescription(plan.prescription_id);
    if (plan.status !== 'ACTIVE') throw new BadRequestException('The treatment plan is not active');
    const perFraction = num(rx.dose_per_fraction_gy) ?? 0;
    const planned = Number(rx.planned_fractions) || 0;
    const total = num(rx.total_dose_gy) ?? 0;
    if (!(perFraction > 0) || !planned || !(total > 0)) throw new BadRequestException('The prescription has no dose or number of fractions');
    const mismatch = doseMismatch(total, perFraction, planned);
    if (mismatch) throw new BadRequestException(`The prescription does not add up: ${mismatch}`);

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT id FROM plugin_oncology.radiation_prescriptions WHERE id = $1::uuid FOR UPDATE`, rx.id);
      const course = await this.radiationCourse(tx as unknown as PrismaService, rx.id, tenantId);
      const remaining = planned - course.length;
      if (remaining <= 0) throw new BadRequestException(`All ${planned} prescribed fractions are already scheduled`);
      const count = data.fractionCount === undefined || data.fractionCount === null || data.fractionCount === '' ? remaining : Number(data.fractionCount);
      if (count !== remaining) throw new BadRequestException(`The prescription needs ${remaining} more fraction${remaining === 1 ? '' : 's'}, not ${count}`);
      const dose = num(data.dosePerFractionGy) ?? perFraction;
      if (Math.abs(dose - perFraction) > 0.001) throw new BadRequestException(`The prescribed dose is ${perFraction} Gy per fraction, not ${dose} Gy`);
      const startDate = isoDay(data.startDate) || isoDay(rx.planned_start_date);
      if (!isIsoDate(startDate)) throw new BadRequestException('startDate (YYYY-MM-DD) is required');
      const { value: pattern, errors } = parsePattern(data.schedulePattern ?? rx.schedule_pattern);
      if (errors.length) throw new BadRequestException(errors.join('; '));

      const last = await tx.$queryRawUnsafe<[{ n: number }]>(
        `SELECT COALESCE(MAX(fraction_number), 0)::int AS n FROM plugin_oncology.radiation_fractions WHERE treatment_plan_id = $1::uuid`, plan.id,
      );
      const fractions = planFractions({ startDate, count, dosePerFraction: perFraction, pattern, firstNumber: last[0].n + 1 });
      if (fractions.length < count) throw new BadRequestException('The treatment pattern leaves no dates for the fractions');
      const rows = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO plugin_oncology.radiation_fractions
           (id, tenant_id, treatment_plan_id, fraction_number, planned_date, planned_dose_gy, treatment_machine, status, created_at, updated_at)
         SELECT gen_random_uuid(), $1::uuid, $2::uuid, f.n, f.d::date, $4::numeric, $5, 'SCHEDULED', NOW(), NOW()
         FROM jsonb_to_recordset($3::jsonb) AS f(n int, d text)
         RETURNING *`,
        tenantId, plan.id, JSON.stringify(fractions.map((f) => ({ n: f.fractionNumber, d: f.date }))),
        perFraction, data.treatmentMachine || plan.treatment_machine || null,
      );
      await tx.$executeRawUnsafe(
        `UPDATE plugin_oncology.radiation_prescriptions SET schedule_pattern = $2::jsonb,
           planned_start_date = CASE WHEN $4 THEN $3::date ELSE planned_start_date END
         WHERE id = $1::uuid`,
        rx.id, JSON.stringify(pattern), startDate, course.length === 0,
      );
      await this.refreshRadiationEndDate(tx as unknown as PrismaService, rx.id, tenantId);
      return rows.sort((a, b) => a.fraction_number - b.fraction_number);
    });
  }

  private async getFractionContext(db: Pick<PrismaService, '$queryRawUnsafe'>, id: string, tenantId: string): Promise<Record<string, any>> {
    const rows = await db.$queryRawUnsafe<any[]>(
      `SELECT f.*, tp.prescription_id, tp.planning_status, tp.status AS plan_status
       FROM plugin_oncology.radiation_fractions f
       JOIN plugin_oncology.radiation_treatment_plans tp ON tp.id = f.treatment_plan_id
       WHERE f.id = $1::uuid AND f.tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Radiation fraction '${id}' not found`);
    return rows[0];
  }

  /** Re-dates or annotates a fraction. Delivering and missing have their own actions. */
  async updateRadiationFraction(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const existing = await this.getFractionContext(this.prisma, id, tenantId);
    if (data.status === 'MISSED' && existing.status !== 'MISSED') {
      return (await this.missFraction(id, { reason: data.interruptionReason, makeUp: 'none' })).fraction;
    }
    if (data.status !== undefined && data.status !== existing.status) {
      throw new BadRequestException('Use the deliver, miss or move action to change a fraction');
    }
    if (data.plannedDoseGy !== undefined || data.deliveredDoseGy !== undefined || data.actualDate !== undefined) {
      throw new BadRequestException('Doses come from the prescription and are recorded when the fraction is delivered');
    }
    const open = ['SCHEDULED', 'RESCHEDULED'].includes(existing.status);
    const moved = data.plannedDate !== undefined && isoDay(data.plannedDate) !== isoDay(existing.planned_date);
    if (moved && !open) throw new BadRequestException(`A ${String(existing.status).toLowerCase()} fraction cannot be moved`);
    if (moved) await this.assertFractionDateFree(this.prisma, existing.prescription_id, tenantId, data.plannedDate, id);
    const r = await this.updateRow('radiation_fractions', id, data, {
      plannedDate: { column: 'planned_date', cast: 'date', required: 'Planned date' },
      treatmentMachine: { column: 'treatment_machine' },
      radiationTherapistId: { column: 'radiation_therapist_id', cast: 'uuid' },
      interruptionReason: { column: 'interruption_reason' },
      verificationCompleted: { column: 'verification_completed', required: 'Verification' },
    }, moved ? { set: [`status = 'RESCHEDULED'`] } : {});
    if (moved) await this.refreshRadiationEndDate(this.prisma, existing.prescription_id, tenantId);
    return r;
  }

  /** At most two fractions of a course on one day. */
  private async assertFractionDateFree(db: Pick<PrismaService, '$queryRawUnsafe'>, prescriptionId: string, tenantId: string, date: unknown, exceptId: string) {
    if (!isIsoDate(date)) throw new BadRequestException('Choose a date (YYYY-MM-DD)');
    const course = await this.radiationCourse(db, prescriptionId, tenantId);
    if (course.filter((f) => f.id !== exceptId && isoDay(f.planned_date) === date).length >= 2) {
      throw new BadRequestException(`Two fractions are already planned on ${date}`);
    }
  }

  /**
   * Records a delivered fraction. Needs an active prescription and an approved plan;
   * a dose other than planned needs a reason, and the course can never exceed the
   * prescribed total.
   */
  async deliverFraction(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const userId = this.getCurrentUserId();
    if (!userId) throw new BadRequestException('A signed-in user is required to deliver a fraction');
    const when = data.actualDate ? new Date(data.actualDate as string) : new Date();
    if (Number.isNaN(when.getTime())) throw new BadRequestException('Delivery time is not a valid date and time');
    if (when.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('Delivery time cannot be in the future');

    const { fraction, rx, first } = await this.prisma.$transaction(async (tx) => {
      const db = tx as unknown as PrismaService;
      const context = await this.getFractionContext(db, id, tenantId);
      // Locking the prescription makes the running total safe against a second delivery at the same moment
      const rxRows = await tx.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.radiation_prescriptions WHERE id = $1::uuid AND tenant_id = $2::uuid FOR UPDATE`,
        context.prescription_id, tenantId,
      );
      const rxRow = rxRows[0];
      const f = await this.getFractionContext(db, id, tenantId);
      if (rxRow.status !== 'ACTIVE') throw new BadRequestException(`Fractions can be delivered only while the prescription is active (it is ${String(rxRow.status).toLowerCase()})`);
      if (f.planning_status !== 'APPROVED' || f.plan_status !== 'ACTIVE') throw new BadRequestException('The treatment plan is not approved');
      if (!['SCHEDULED', 'RESCHEDULED'].includes(f.status)) throw new BadRequestException(`This fraction is already ${String(f.status).toLowerCase()}`);

      const planned = num(f.planned_dose_gy) ?? num(rxRow.dose_per_fraction_gy);
      const dose = num(data.deliveredDoseGy) ?? planned;
      if (!dose || !(dose > 0)) throw new BadRequestException('Delivered dose must be more than 0 Gy');
      const reason = typeof data.doseVarianceReason === 'string' ? data.doseVarianceReason.trim() : '';
      const differs = planned === null || Math.abs(dose - planned) > 0.001;
      if (differs && !reason) throw new BadRequestException(`The planned dose is ${planned ?? 'not set'} Gy; give a reason for delivering ${dose} Gy`);

      const delivered = (await this.radiationCourse(db, rxRow.id, tenantId)).filter((x) => x.status === 'DELIVERED');
      const sum = delivered.reduce((s, x) => s + (num(x.delivered_dose_gy) ?? 0), 0);
      const total = num(rxRow.total_dose_gy) ?? 0;
      if (sum + dose > total + doseTolerance(rxRow.planned_fractions ?? 1)) {
        throw new BadRequestException(`${Math.round((sum + dose) * 100) / 100} Gy would exceed the prescribed total of ${total} Gy (${Math.round(sum * 100) / 100} Gy delivered so far)`);
      }
      const gap = Number(rxRow.schedule_pattern?.minGapHours) || DEFAULT_MIN_GAP_HOURS;
      const close = delivered.find((x) => x.actual_date && Math.abs(new Date(x.actual_date).getTime() - when.getTime()) < gap * 3_600_000);
      if (close) throw new BadRequestException(`Fraction ${close.fraction_number} was delivered less than ${gap} hours from this time`);

      const rows = await tx.$queryRawUnsafe<any[]>(
        `UPDATE plugin_oncology.radiation_fractions SET
          status                  = 'DELIVERED',
          actual_date             = $3::timestamptz,
          delivered_dose_gy       = $4::numeric,
          dose_variance_reason    = $5,
          treatment_machine       = COALESCE($6, treatment_machine),
          radiation_therapist_id  = $7::uuid,
          verification_completed  = COALESCE($8, verification_completed),
          updated_at              = NOW()
        WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
        id, tenantId, when.toISOString(), dose, differs ? reason : null,
        data.treatmentMachine || null, data.radiationTherapistId || userId, data.verificationCompleted ?? null,
      );
      return { fraction: rows[0], rx: rxRow, first: delivered.length === 0 };
    });

    if (first) {
      await this.logTimelineEvent({
        patientId: rx.patient_id,
        cancerDiagnosisId: rx.cancer_profile_id ?? null,
        eventType: 'radiation_started',
        eventDate: fraction.actual_date,
        title: `Radiation Started: ${rx.modality ? `${rx.modality} ` : ''}${num(rx.total_dose_gy)} Gy`,
        sourceEntity: 'radiation_prescription',
        sourceId: rx.id,
        metadata: {
          totalDoseGy: num(rx.total_dose_gy), plannedFractions: rx.planned_fractions, modality: rx.modality, technique: rx.technique,
        },
        severity: 'milestone',
      });
    }
    return fraction;
  }

  /**
   * Marks a fraction missed and, unless told otherwise, adds a make-up fraction:
   * 'append' puts it on the next treatment day after the course, 'date' on a chosen
   * day, 'none' leaves the course short.
   */
  async missFraction(id: string, data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const reason = this.rule(() => requireReason(data.reason, 'mark a fraction as missed'));
    const makeUp = (data.makeUp as string) ?? 'append';
    if (!['append', 'date', 'none'].includes(makeUp)) throw new BadRequestException('makeUp must be append, date or none');

    return this.prisma.$transaction(async (tx) => {
      const db = tx as unknown as PrismaService;
      const f = await this.getFractionContext(db, id, tenantId);
      const rx = (await tx.$queryRawUnsafe<any[]>(
        `SELECT * FROM plugin_oncology.radiation_prescriptions WHERE id = $1::uuid AND tenant_id = $2::uuid FOR UPDATE`, f.prescription_id, tenantId,
      ))[0];
      const missed = await tx.$queryRawUnsafe<any[]>(
        `UPDATE plugin_oncology.radiation_fractions SET status = 'MISSED', interruption_reason = $3, updated_at = NOW()
         WHERE id = $1::uuid AND tenant_id = $2::uuid AND status IN ('SCHEDULED','RESCHEDULED') RETURNING *`,
        id, tenantId, reason,
      );
      if (!missed.length) throw new BadRequestException(`A ${String(f.status).toLowerCase()} fraction cannot be marked missed`);

      let replacement: Record<string, any> | null = null;
      if (makeUp !== 'none') {
        let date: string;
        if (makeUp === 'date') {
          date = String(data.date ?? '');
          await this.assertFractionDateFree(db, f.prescription_id, tenantId, date, id);
          if (f.planned_date && date < isoDay(f.planned_date)) throw new BadRequestException('The make-up date is before the missed date');
        } else {
          const { value: pattern } = parsePattern(rx.schedule_pattern);
          const course = await this.radiationCourse(db, f.prescription_id, tenantId);
          const last = [isoDay(f.planned_date), ...course.map((x) => isoDay(x.planned_date))].filter(Boolean).sort().at(-1) || isoDay(new Date());
          const perDay = sessionsPerDay(pattern);
          // A twice-daily course may have room for one more on its last day
          const onLast = course.filter((x) => isoDay(x.planned_date) === last).length;
          date = onLast > 0 && onLast < perDay && isTreatmentDate(last, pattern)
            ? last
            : treatmentDates(shiftDate(last, 1), 1, pattern)[0]!;
        }
        const added = await tx.$queryRawUnsafe<any[]>(
          `INSERT INTO plugin_oncology.radiation_fractions
             (id, tenant_id, treatment_plan_id, fraction_number, planned_date, planned_dose_gy, treatment_machine, status, created_at, updated_at)
           SELECT gen_random_uuid(), $1::uuid, $2::uuid,
                  (SELECT MAX(fraction_number) + 1 FROM plugin_oncology.radiation_fractions WHERE treatment_plan_id = $2::uuid),
                  $3::date, $4::numeric, $5, 'SCHEDULED', NOW(), NOW()
           RETURNING *`,
          tenantId, f.treatment_plan_id, date, num(f.planned_dose_gy) ?? num(rx.dose_per_fraction_gy), f.treatment_machine,
        );
        replacement = added[0];
      }
      const endDate = await this.refreshRadiationEndDate(db, f.prescription_id, tenantId);
      return { fraction: missed[0], replacement, plannedEndDate: endDate };
    });
  }

  // ============================================================
  // Radiation Oncology — On-Treatment Reviews
  // ============================================================

  async listOnTreatmentReviews(prescriptionId: string, page = 1, limit = 50) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.radiation_on_treatment_reviews
       WHERE prescription_id = $1::uuid AND tenant_id = $2::uuid
       ORDER BY review_date DESC LIMIT $3 OFFSET $4`,
      prescriptionId, tenantId, limit, (page - 1) * limit,
    );
    return { data: rows };
  }

  async getOnTreatmentReview(id: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.radiation_on_treatment_reviews
       WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`On-treatment review '${id}' not found`);
    return rows[0];
  }

  async createOnTreatmentReview(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const userId = this.getCurrentUserId();
    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.radiation_on_treatment_reviews (
        id, tenant_id, prescription_id, review_date, week_number,
        toxicity_grade, pain_score, weight_kg,
        treatment_break_required, review_notes, reviewed_by,
        created_at, updated_at
      ) VALUES (
        gen_random_uuid(), $1::uuid, $2::uuid, $3::timestamptz, $4,
        $5, $6, $7::numeric,
        $8, $9, $10::uuid,
        NOW(), NOW()
      ) RETURNING *`,
      tenantId,
      data.prescriptionId,
      data.reviewDate,
      data.weekNumber ?? null,
      data.toxicityGrade ?? null,
      data.painScore ?? null,
      data.weightKg ?? null,
      data.treatmentBreakRequired ?? false,
      data.reviewNotes ?? null,
      (data.reviewedBy as string) || userId,
    );
    return results[0];
  }

  async updateOnTreatmentReview(id: string, data: Record<string, unknown>) {
    const r = await this.updateRow('radiation_on_treatment_reviews', id, data, {
      reviewDate: { column: 'review_date', cast: 'timestamptz', required: 'Review date' },
      weekNumber: { column: 'week_number' },
      toxicityGrade: { column: 'toxicity_grade' },
      painScore: { column: 'pain_score' },
      weightKg: { column: 'weight_kg', cast: 'numeric' },
      treatmentBreakRequired: { column: 'treatment_break_required', required: 'Treatment break' },
      reviewNotes: { column: 'review_notes' },
    });
    if (!r) throw new NotFoundException(`On-treatment review '${id}' not found`);
    return r;
  }

  // ============================================================
  // Radiation Oncology — Completion Summaries
  // ============================================================

  async getCompletionSummary(prescriptionId: string) {
    const tenantId = this.getTenantId();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM plugin_oncology.radiation_completion_summaries
       WHERE prescription_id = $1::uuid AND tenant_id = $2::uuid`,
      prescriptionId, tenantId,
    );
    if (!rows.length) throw new NotFoundException(`Completion summary for prescription '${prescriptionId}' not found`);
    return rows[0];
  }

  /**
   * Closes a course. Delivered fractions and dose are added up here, never taken
   * from the request; stopping short needs a reason.
   */
  async createCompletionSummary(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const userId = this.getCurrentUserId();
    if (!data.prescriptionId) throw new BadRequestException('prescriptionId is required');
    const rx = await this.getRadiationPrescription(data.prescriptionId as string);
    if (!['ACTIVE', 'COMPLETED'].includes(rx.status)) throw new BadRequestException(`A ${String(rx.status).toLowerCase()} prescription cannot be completed`);

    const counts = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*) FILTER (WHERE f.status = 'DELIVERED')::int AS delivered,
              COALESCE(SUM(f.delivered_dose_gy) FILTER (WHERE f.status = 'DELIVERED'), 0) AS dose,
              COUNT(*) FILTER (WHERE f.status = 'MISSED')::int AS missed,
              MAX(f.actual_date) AS last_delivered
       FROM plugin_oncology.radiation_fractions f
       JOIN plugin_oncology.radiation_treatment_plans tp ON tp.id = f.treatment_plan_id
       WHERE tp.prescription_id = $1::uuid AND f.tenant_id = $2::uuid`,
      rx.id, tenantId,
    );
    const delivered = counts[0].delivered as number;
    const dose = num(counts[0].dose) ?? 0;
    const planned = Number(rx.planned_fractions) || 0;
    const total = num(rx.total_dose_gy) ?? 0;
    const short = delivered < planned || dose < total - doseTolerance(planned || 1);
    const earlyReason = short
      ? this.rule(() => requireReason(data.earlyCompletionReason, `complete the course with ${delivered} of ${planned} fractions (${dose} of ${total} Gy) delivered`))
      : null;

    const r = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO plugin_oncology.radiation_completion_summaries (
          id, tenant_id, prescription_id, completion_date,
          planned_total_dose_gy, delivered_total_dose_gy,
          planned_fractions, delivered_fractions,
          interruptions, interruption_notes, early_completion_reason,
          acute_toxicity_summary, response_assessment_plan, followup_plan,
          completed_by, created_at, updated_at
        ) VALUES (
          gen_random_uuid(), $1::uuid, $2::uuid, $3::date,
          $4::numeric, $5::numeric,
          $6, $7,
          $8, $9, $10,
          $11, $12, $13,
          $14::uuid, NOW(), NOW()
        ) ON CONFLICT (prescription_id) DO UPDATE SET
          completion_date          = EXCLUDED.completion_date,
          planned_total_dose_gy    = EXCLUDED.planned_total_dose_gy,
          delivered_total_dose_gy  = EXCLUDED.delivered_total_dose_gy,
          planned_fractions        = EXCLUDED.planned_fractions,
          delivered_fractions      = EXCLUDED.delivered_fractions,
          interruptions            = EXCLUDED.interruptions,
          interruption_notes       = EXCLUDED.interruption_notes,
          early_completion_reason  = EXCLUDED.early_completion_reason,
          acute_toxicity_summary   = EXCLUDED.acute_toxicity_summary,
          response_assessment_plan = EXCLUDED.response_assessment_plan,
          followup_plan            = EXCLUDED.followup_plan,
          completed_by             = EXCLUDED.completed_by,
          updated_at               = NOW()
        RETURNING *`,
        tenantId,
        rx.id,
        isoDay(data.completionDate) || isoDay(counts[0].last_delivered) || isoDay(new Date()),
        total,
        dose,
        planned,
        delivered,
        data.interruptions === true || counts[0].missed > 0,
        data.interruptionNotes || null,
        earlyReason,
        data.acuteToxicitySummary || null,
        data.responseAssessmentPlan || null,
        data.followupPlan || null,
        userId,
      );
      await tx.$executeRawUnsafe(
        `UPDATE plugin_oncology.radiation_prescriptions SET status = 'COMPLETED', updated_at = NOW()
         WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        rx.id, tenantId,
      );
      await tx.$executeRawUnsafe(
        `UPDATE plugin_oncology.radiation_fractions f SET status = 'CANCELLED', interruption_reason = COALESCE($3, interruption_reason), updated_at = NOW()
         FROM plugin_oncology.radiation_treatment_plans tp
         WHERE tp.id = f.treatment_plan_id AND tp.prescription_id = $1::uuid AND f.tenant_id = $2::uuid AND f.status IN ('SCHEDULED','RESCHEDULED')`,
        rx.id, tenantId, earlyReason,
      );
      return rows[0];
    });

    const event = {
      title: `Radiation Completed: ${dose} Gy / ${delivered} fx delivered`,
      metadata: {
        deliveredTotalDoseGy: dose, deliveredFractions: delivered, plannedTotalDoseGy: total, plannedFractions: planned,
        interruptions: r.interruptions, earlyCompletionReason: earlyReason,
      },
    };
    if (rx.status === 'COMPLETED') {
      await this.amendTimelineEvent({ sourceId: rx.id, eventType: 'radiation_completed', eventDate: r.completion_date, ...event });
    } else {
      await this.logTimelineEvent({
        patientId: rx.patient_id,
        cancerDiagnosisId: rx.cancer_profile_id ?? null,
        eventType: 'radiation_completed',
        eventDate: r.completion_date ?? r.created_at,
        ...event,
        sourceEntity: 'radiation_prescription',
        sourceId: rx.id,
        severity: 'milestone',
      });
    }
    return r;
  }

  // ============================================================
  // Cancer Timeline
  // ============================================================

  /**
   * Timeline events, oldest first. Chemo and radiation events carry their course's
   * current state (`metadata.course`), looked up now rather than stored, so the
   * screen can group by course and tell a finished cycle from a started one.
   * A date-only `toDate` includes that whole day.
   */
  async listTimeline(
    patientId: string,
    filters: { eventType?: string; fromDate?: string; toDate?: string; cancerDiagnosisId?: string } = {},
  ) {
    const tenantId = this.getTenantId();
    let query = `SELECT * FROM plugin_oncology.cancer_timeline_events
      WHERE tenant_id = $1::uuid AND patient_id = $2::uuid`;
    const params: unknown[] = [tenantId, patientId];
    const add = (sql: string, v: unknown) => { params.push(v); query += ` AND ${sql.replace('?', `$${params.length}`)}`; };
    for (const d of [filters.fromDate, filters.toDate]) {
      if (d && Number.isNaN(Date.parse(d))) throw new BadRequestException(`'${d}' is not a date`);
    }

    if (filters.cancerDiagnosisId) add('cancer_diagnosis_id = ?::uuid', filters.cancerDiagnosisId);
    if (filters.eventType) add('event_type = ?', filters.eventType);
    if (filters.fromDate) add('event_date >= ?::timestamptz', filters.fromDate);
    if (filters.toDate) {
      if (isIsoDate(filters.toDate)) add('event_date < ?::timestamptz', shiftDate(filters.toDate, 1));
      else add('event_date < ?::timestamptz', filters.toDate);
    }

    query += ` ORDER BY event_date ASC, created_at ASC`;
    const rows = await this.prisma.$queryRawUnsafe<any[]>(query, ...params);
    const [chemo, radiation] = await Promise.all([
      this.chemoCourses(tenantId, [...new Set(rows.filter((r) => r.source_entity === 'chemo_order' && r.source_id).map((r) => r.source_id))]),
      this.radiationCourses(tenantId, [...new Set(rows.filter((r) => r.source_entity === 'radiation_prescription' && r.source_id).map((r) => r.source_id))]),
    ]);
    return {
      data: rows.map((r) => {
        const course = chemo.get(r.source_id) ?? radiation.get(r.source_id);
        return course ? { ...r, metadata: { ...(r.metadata ?? {}), course } } : r;
      }),
    };
  }

  private async chemoCourses(tenantId: string, orderIds: string[]): Promise<Map<string, Record<string, unknown>>> {
    if (!orderIds.length) return new Map();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT co.id, co.status, co.cycle_number, co.day_number, co.treatment_plan_id, co.protocol_id,
              COALESCE(tp.protocol_snapshot->>'name', cp.name) AS protocol,
              cp.phases, cp.regimen, cp.total_cycles, cp.cycle_duration_days,
              (SELECT COUNT(*)::int FROM plugin_oncology.treatment_cycles c WHERE c.treatment_plan_id = co.treatment_plan_id) AS plan_cycles,
              (SELECT array_agg(d.cycle_day ORDER BY d.cycle_day) FROM plugin_oncology.treatment_days d
                WHERE d.treatment_plan_id = co.treatment_plan_id AND d.cycle_number = co.cycle_number AND d.status NOT IN ('skipped','cancelled')) AS plan_days,
              pc.completed AS plan_completed_cycles
       FROM plugin_oncology.chemo_orders co
       JOIN plugin_oncology.chemo_protocols cp ON cp.id = co.protocol_id
       LEFT JOIN plugin_oncology.treatment_plans tp ON tp.id = co.treatment_plan_id
       LEFT JOIN (
         SELECT treatment_plan_id, COUNT(*) FILTER (WHERE done)::int AS completed
         FROM (SELECT treatment_plan_id, cycle_number, bool_and(status = 'given') AS done
               FROM plugin_oncology.treatment_days
               WHERE tenant_id = $1::uuid AND status NOT IN ('skipped','cancelled')
                 AND treatment_plan_id IN (SELECT treatment_plan_id FROM plugin_oncology.chemo_orders WHERE id = ANY($2::uuid[]))
               GROUP BY 1, 2) cycles
         GROUP BY 1
       ) pc ON pc.treatment_plan_id = co.treatment_plan_id
       WHERE co.tenant_id = $1::uuid AND co.id = ANY($2::uuid[])`,
      tenantId, orderIds,
    );
    return new Map(rows.map((r) => {
      let days: number[] | null = r.plan_days ?? null;
      let total = r.plan_cycles || null;
      if (!r.treatment_plan_id) {
        const { phases } = normalizeProtocolRow({ phases: r.phases, regimen: r.regimen, total_cycles: r.total_cycles, cycle_duration_days: r.cycle_duration_days });
        const at = locateCycle(phases, r.cycle_number);
        days = at ? treatmentDaysOfCycle(phases[at.phaseIndex]!, at.phaseCycle) : null;
        total = r.total_cycles;
      }
      return [r.id, {
        treatmentPlanId: r.treatment_plan_id, protocolId: r.protocol_id, protocol: r.protocol, orderStatus: r.status,
        cycleNumber: r.cycle_number, dayNumber: r.day_number, cycleTreatmentDays: days, totalCycles: total,
        // From the schedule; absent on orders written by hand, where the events are counted instead
        ...(r.plan_completed_cycles !== null ? { completedCycles: r.plan_completed_cycles } : {}),
      }];
    }));
  }

  private async radiationCourses(tenantId: string, prescriptionIds: string[]): Promise<Map<string, Record<string, unknown>>> {
    if (!prescriptionIds.length) return new Map();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT rp.id, rp.status, rp.modality, rp.technique, rp.total_dose_gy, rp.planned_fractions, s.icdo_site_name AS site,
              COUNT(f.id) FILTER (WHERE f.status = 'DELIVERED')::int AS delivered,
              COALESCE(SUM(f.delivered_dose_gy) FILTER (WHERE f.status = 'DELIVERED'), 0) AS dose
       FROM plugin_oncology.radiation_prescriptions rp
       LEFT JOIN plugin_oncology.oncology_primary_site_master s ON s.id = rp.treatment_site_id AND s.tenant_id = rp.tenant_id
       LEFT JOIN plugin_oncology.radiation_treatment_plans tp ON tp.prescription_id = rp.id
       LEFT JOIN plugin_oncology.radiation_fractions f ON f.treatment_plan_id = tp.id
       WHERE rp.tenant_id = $1::uuid AND rp.id = ANY($2::uuid[])
       GROUP BY rp.id, s.icdo_site_name`,
      tenantId, prescriptionIds,
    );
    return new Map(rows.map((r) => [r.id, {
      prescriptionStatus: r.status, modality: r.modality, technique: r.technique, site: r.site,
      totalDoseGy: num(r.total_dose_gy), plannedFractions: r.planned_fractions,
      deliveredFractions: r.delivered, deliveredDoseGy: num(r.dose),
    }]));
  }

  // Manual timeline entries can only claim categories that don't have a
  // structured clinical workflow of their own — 'diagnosis'/'staging'/
  // 'chemotherapy'/'radiation'/'care_plan'/'tumor_board' are always
  // derived from real records, never spoofable via a free-text note.
  private static readonly MANUAL_TIMELINE_CATEGORIES = new Set(['custom', 'surgery', 'response', 'follow_up']);
  private static readonly TIMELINE_SEVERITIES = new Set(['milestone', 'info', 'warning', 'adverse']);

  async createCustomTimelineEvent(data: Record<string, unknown>) {
    const tenantId = this.getTenantId();
    const userId = this.getCurrentUserId();

    if (!data.patientId) throw new BadRequestException('patientId is required');
    if (!data.title) throw new BadRequestException('title is required');
    if (!data.eventDate) throw new BadRequestException('eventDate is required');

    const category = typeof data.category === 'string' && OncologyService.MANUAL_TIMELINE_CATEGORIES.has(data.category)
      ? data.category
      : undefined;
    const severity = typeof data.severity === 'string' && OncologyService.TIMELINE_SEVERITIES.has(data.severity)
      ? data.severity
      : 'info';
    const metadata = category ? { category } : {};

    const results = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO plugin_oncology.cancer_timeline_events
        (id, tenant_id, patient_id, cancer_diagnosis_id, event_type, event_date,
         title, description, source_entity, source_id, metadata, severity, created_by, created_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 'custom', $4::timestamptz,
               $5, $6, 'manual', NULL, $7::jsonb, $8, $9::uuid, NOW())
       RETURNING *`,
      tenantId,
      data.patientId,
      data.cancerDiagnosisId ?? null,
      data.eventDate,
      data.title,
      data.description ?? null,
      JSON.stringify(metadata),
      severity,
      userId,
    );
    return results[0];
  }

  async deleteTimelineEvent(id: string) {
    const tenantId = this.getTenantId();
    const existing = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, source_entity FROM plugin_oncology.cancer_timeline_events WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId,
    );
    if (!existing.length) throw new NotFoundException(`Timeline event '${id}' not found`);
    if (existing[0].source_entity !== 'manual') {
      throw new BadRequestException('Only manually-added timeline events can be deleted');
    }
    await this.prisma.$queryRawUnsafe(
      `DELETE FROM plugin_oncology.cancer_timeline_events WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, tenantId,
    );
    return { success: true };
  }
}
