# Oncology Plugin — API Endpoints

**Base path:** `/api/v1/plugins/oncology`  
**Service:** Clinical (default port 3011)  
**Auth:** Bearer JWT required on all endpoints  
**Required headers:** `x-tenant-id`, `x-user-id`, `x-facility-id`  
**Plugin guard:** `feature.nav.oncology` must be `true` in `instance_configs`

### List paging and search

The list endpoints for registry, staging, tumor board, care plans, protocols, chemo orders,
radiation prescriptions and treatment plans share one paging contract:

- `page` (default 1) and `limit` (default 20) must be whole numbers; anything else returns `400`.
  `page` is floored at 1 and `limit` is clamped to 1–500. Pickers ask for up to 500 rows.
- The response is `{ "success": true, "data": [...], "pagination": { "page", "limit", "total" } }`,
  where `total` is a `COUNT` over the same joins and filters, so clients page until
  `page * limit >= total`.
- `search` is a case-insensitive substring match, sent to Postgres as a bound `ILIKE` parameter.
  `%`, `_` and `\` in the term match literally (registry search does not escape them yet).
  Where the list joins patients, search also matches MRN, display name, and first and last name.

---

## Dashboard

### Get Dashboard Summary
```
GET /api/v1/plugins/oncology/dashboard?date=YYYY-MM-DD
```
**Permission:** `oncology.registry.read`

One-call summary behind the Oncology Dashboard (`/oncology/dashboard`). Every figure is scoped to the
caller's tenant. `date` is the board day (defaults to today, server time); it drives the day's chemo,
day-care and radiation figures and the tumour-board windows. Approval queues and caseload figures are
across all dates.

"Active disease" means `clinical_status` in `active`, `recurrence`, `relapsed`.

| Field | Meaning |
|-------|---------|
| `caseload.activePatients` / `registeredPatients` | Distinct patients with active disease / any diagnosis |
| `caseload.newDiagnosesLast30Days` | Diagnoses dated in the 30 days up to `date` |
| `caseload.metastatic` | Active diagnoses with `metastatic_status = 'distant'` |
| `caseload.byClinicalStatus`, `byCancerType` | `{ key, count }` rows; cancer types are active disease, top 8 |
| `pathwayGaps.unstaged` | Active diagnoses with no staging record |
| `pathwayGaps.withoutCarePlan` | Active diagnoses with no `draft`/`active`/`on_hold` care plan |
| `pathwayGaps.notDiscussedAtTumorBoard` | Active diagnoses never put on a tumour board |
| `chemo.ordersToday`, `inProgressToday`, `completedToday` | Chemo orders scheduled on `date` (cancelled excluded) |
| `chemo.awaitingApproval` / `awaitingVerification` / `held` | Orders in `pending` / `approved` / `held` (any date) |
| `dayCare.*` | Treatment days on `date`: scheduled (not skipped/cancelled), `planned` (no order yet), `ordered`, `given`, `held` |
| `radiation.activeCourses` / `prescriptionsAwaitingApproval` | Prescriptions `ACTIVE` / `DRAFT` |
| `radiation.fractionsToday`, `fractionsDelivered`, `fractionsMissed` | Fractions planned on `date` |
| `tumorBoard.today`, `next7Days`, `overdue` | Cases meeting on `date`; open (`scheduled`/`in_review`) cases in the next 7 days; open cases dated before `date` |
| `tumorBoard.upcoming[]` | Up to 6 open cases from 30 days before `date`, oldest first, with `patient` |
| `plans.*` | Care plans `draft`/`active`; treatment schedules `active`/`on_hold` |
| `ordersNeedingAction[]` | Up to 8 chemo orders in `pending`/`approved`/`held`, earliest scheduled first, with `patient` |

`patient` is `{ patientId, mrn, displayName, gender, age }` or null.

### Get Population Health
```
GET /api/v1/plugins/oncology/dashboard/population?months=0
```
**Permission:** `oncology.registry.read`

Population health view behind the dashboard's **Population health** tab. The cohort is every diagnosis
in the caller's tenant dated within `months` of today (`0` or omitted = all time; capped at 240).

Derived per diagnosis:
- **Stage at diagnosis**: the earliest staging record's `stage_group`, folded to `0`, `I`, `II`, `III`,
  `IV` (sub-stages such as `IIIB` fold to `III`; `is`/`Tis` to `0`) or `Unstaged`.
- **Age at diagnosis**: from the patient's date of birth to `diagnosis_date`.
- **First treatment**: the earliest of the first non-draft, non-cancelled chemo order's
  `scheduled_date`, a non-cancelled treatment schedule's `start_date` and a non-cancelled radiation
  prescription's `planned_start_date` (linked by `cancer_profile_id`). Days to treatment counts only
  starts on or after the diagnosis date.
- **Treatment intent**: the first non-cancelled care plan's intent.

| Field | Meaning |
|-------|---------|
| `summary.diagnoses`, `patients` | Diagnoses and distinct patients in the cohort |
| `summary.medianAgeAtDiagnosis` | Median age at diagnosis (years) |
| `summary.lateStagePercent` / `stagedPercent` | Stage III–IV as a share of staged diagnoses / staged share of all |
| `summary.metastaticPercent` | `metastatic_status = 'distant'` share |
| `summary.medianDaysToTreatment`, `treatedWithin30DaysPercent`, `withTreatmentDate` | Diagnosis to first treatment, over diagnoses with a start date |
| `summary.remissionPercent` / `recurrencePercent` | `remission`/`resolved` share / `recurrence`/`relapsed` or `is_recurrence` share |
| `summary.curativeIntentPercent` | Curative share of diagnoses with a care-plan intent |
| `incidenceByMonth[]` | `{ month: 'YYYY-MM', count }` for the last 12 calendar months, zero-filled |
| `ageGender[]` | `{ band, male, female, other }` for bands `0-17`, `18-39`, `40-49`, `50-59`, `60-69`, `70+` (and `Unknown` when present) |
| `stageAtDiagnosis[]` | `{ stage, count }` for `0`, `I`, `II`, `III`, `IV`, `Unstaged` |
| `byCancerType[]` | Top 10 cancer types: diagnoses, median age, late-stage %, median days to treatment, remission % |
| `byCity[]` | Top 8 cities by distinct patients (`Not recorded` when blank) |
| `byClinicalStatus[]`, `byTreatmentIntent[]` | `{ key, count }`; intent `not_set` when no care plan |
| `screenableCancers[]` | Breast, cervical, oral and colorectal cancers (matched on `cancer_type`): diagnoses and late-stage % |

Percentages are whole numbers, or null when the denominator is zero. Survival is not reported: the
patient record has no date of death.

---

## Cancer Diagnosis

### List Diagnoses
```
GET /api/v1/plugins/oncology/diagnoses
```
**Permission:** `oncology.diagnosis.read`

**Query params:**
| Param | Type | Description |
|-------|------|-------------|
| `patientId` | UUID | Filter by patient |
| `clinicalStatus` | string | active, remission, recurrence, relapsed, resolved |
| `cancerType` | string | ILIKE search |
| `page` | number | Default 1 |
| `limit` | number | Default 20 |

**Response:**
```json
{
  "success": true,
  "data": [...],
  "total": 42,
  "page": 1,
  "limit": 20
}
```

---

### Get Diagnosis
```
GET /api/v1/plugins/oncology/diagnoses/:id
```
**Permission:** `oncology.diagnosis.read`

Returns the diagnosis record with latest staging and active care plan via subqueries.

---

### Create Diagnosis
```
POST /api/v1/plugins/oncology/diagnoses
```
**Permission:** `oncology.diagnosis.write`  
**HTTP status on success:** 201

**Request body:**
```json
{
  "patientId": "uuid",
  "cancerType": "Breast Cancer",
  "primarySite": "Upper outer quadrant of breast",
  "primarySiteCode": "C50.4",
  "laterality": "left",
  "histologyMorphology": "Infiltrating duct carcinoma",
  "morphologyCode": "8500/3",
  "icdCode": "C50.911",
  "diagnosisDate": "2024-01-15",
  "clinicalStatus": "active",
  "verificationStatus": "confirmed",
  "grade": "G2",
  "metastaticStatus": "localized",
  "isRecurrence": false,
  "ecogAtDiagnosis": 1,
  "notes": "..."
}
```

Required: `patientId`, `cancerType`, `primarySite`, `diagnosisDate`

`diagnosedBy` is resolved automatically from the JWT context (not sent by the client).

---

### Update Diagnosis
```
PUT /api/v1/plugins/oncology/diagnoses/:id
```
**Permission:** `oncology.diagnosis.write`

Partial update — only provided fields are updated (COALESCE pattern in SQL).

---

## Oncology Registry

### List Registry
```
GET /api/v1/plugins/oncology/registry
```
**Permission:** `oncology.registry.read`

Aggregated view: one row per cancer diagnosis, enriched with latest staging and care plan status. `care_plan_status` is the newest open plan (draft, active, on hold), else the newest other non-cancelled plan (for example `completed`), else null.

**Query params:**
| Param | Type | Description |
|-------|------|-------------|
| `cancerType` | string | ILIKE search |
| `clinicalStatus` | string | Filter by status |
| `search` | string | Name/MRN search (via patient JOIN) |
| `page` | number | Default 1 |
| `limit` | number | Default 20 |

**Response row shape:**
```json
{
  "id": "...",
  "patient_id": "...",
  "cancer_type": "Breast Cancer",
  "primary_site": "Upper outer quadrant",
  "clinical_status": "active",
  "metastatic_status": "localized",
  "diagnosis_date": "2024-01-15",
  "latest_stage": "IIA",
  "care_plan_status": "active"
}
```

---

### List Registry Candidates
```
GET /api/v1/plugins/oncology/registry/candidates
```
**Permission:** `oncology.registry.read`

The candidate queue: patients **not** in the registry whose finalised results suggest cancer, one entry per patient, strongest evidence first, then most recent. Computed on each call from `pathology_reports`, `imaging_reports`, `encounter_diagnoses` and `lab_result_items` (tenant-scoped); results already recorded in `registry_candidate_decisions` are left out. Not paginated.

**Query params:**
| Param | Type | Description |
|-------|------|-------------|
| `days` | number | Look-back window on the result date. Default 180, clamped to 1–730 |
| `strength` | string | `high` \| `medium` \| `low` — filter on the patient's strongest evidence |
| `search` | string | Patient name or MRN |
| `patientId` | UUID | One patient (used by the pre-filled registration form) |

**Response:**
```json
{
  "success": true,
  "total": 1,
  "data": [{
    "patientId": "...",
    "strength": "high",
    "latestResultAt": "2026-11-06T10:49:59.572Z",
    "patientDisplay": { "patientId": "...", "mrn": "MRN-0512", "displayName": "...", "age": 52, "gender": "male" },
    "evidence": [{
      "sourceType": "pathology",
      "sourceId": "...",
      "strength": "high",
      "title": "Core biopsy, breast",
      "excerpt": "Left breast, core biopsy: Invasive ductal carcinoma, grade 2.",
      "matchedTerms": ["carcinoma"],
      "resultAt": "2026-11-06T10:49:59.572Z",
      "icdCode": null,
      "orderId": "..."
    }]
  }]
}
```

Strength: `high` = malignant pathology or ICD-10 C00–C97/D00–D09; `medium` = suspicious imaging; `low` = abnormal Oncology-category tumour marker.

`orderId` is the `clinical_orders` row the result belongs to, for opening the report: pathology and tumour markers at `/results/lab/:orderId`, imaging at `/results/imaging/:orderId`. It is `null` for coded diagnoses, which have no report.

---

### Dismiss a Registry Candidate
```
POST /api/v1/plugins/oncology/registry/candidates/:patientId/dismiss
```
**Permission:** `oncology.diagnosis.write`

```json
{ "reason": "Not a cancer case on review", "sources": [{ "sourceType": "pathology", "sourceId": "..." }] }
```

Records each source as `dismissed`. `reason` and at least one source are required (400 otherwise). A later qualifying result for the patient brings them back to the queue.

**Adding from the queue** uses `POST /diagnoses` with an optional `candidateSources` array (same shape as `sources`). After the diagnosis is created, each source is recorded as `added` with the new `cancer_diagnosis_id`.

---

### Get Patient Cancer Summary
```
GET /api/v1/plugins/oncology/registry/:patientId/summary
```
**Permission:** `oncology.registry.read`

Returns the full oncology history for a patient:
```json
{
  "success": true,
  "data": {
    "diagnoses": [...],
    "stagings": [...],
    "tumorBoardCases": [...],
    "carePlans": [...]
  }
}
```

Each diagnosis carries `patientDisplay` (MRN, name, display name, age,
gender), the same shape as `GET /diagnoses`. The cancer timeline page uses it
for its header.

---

### Get Tumour-Marker History
```
GET /api/v1/plugins/oncology/registry/:patientId/labs/history
```
**Permission:** `oncology.registry.read`

Every FINAL or AMENDED numeric result for the patient's oncology tests (lab
catalogue category `Oncology`), oldest first within each test. Rows:
`test_code`, `test_name`, `value_numeric`, `unit`, `ref_range_low`,
`ref_range_high`, `abnormal_flag`, `observed_at` (collection date, else
reported time). The patient cockpit's tumour-marker trends use it.
`GET /registry/:patientId/labs` still returns only the latest result per test.

---

## Tumor Staging

### List Stagings
```
GET /api/v1/plugins/oncology/staging
```
**Permission:** `oncology.staging.read`

**Query params:** `cancerDiagnosisId`, `patientId`, `stagingType`, `search` (cancer type, primary site, stage group, staging system, patient), `page`, `limit`. Paged as described under [List paging and search](#list-paging-and-search).

---

### Get Staging
```
GET /api/v1/plugins/oncology/staging/:id
```
**Permission:** `oncology.staging.read`

---

### Create Staging
```
POST /api/v1/plugins/oncology/staging
```
**Permission:** `oncology.staging.write`

Required: `cancerDiagnosisId`, `stagingDate`, `stagingSystem`, and `stagingEdition` for TNM and FIGO. TNM
systems also need `tCategory`, `nCategory` and `mCategory` (`X` when not assessed).

- Values are stored as codes: `AJCC` → `AJCC TNM`, `8` → `8th`, `cT3` or `T3` → `3`, `3a` → `IIIA`.
- `400` for an unknown code, or a system not used for the diagnosis's cancer type.
- `400` when the stage group contradicts T/N/M (for example M1 with stage II), unless `stageOverrideReason` is
  sent.

---

### Update Staging
```
PUT /api/v1/plugins/oncology/staging/:id
```
**Permission:** `oncology.staging.write`

Partial update. When a staging value changes, the whole record is checked as on create.

---

## Tumor Board

### List Cases
```
GET /api/v1/plugins/oncology/tumor-board
```
**Permission:** `oncology.tumor_board.read`

**Query params:** `cancerDiagnosisId`, `patientId`, `status`, `search` (cancer type, primary site, MDT recommendation, intent, patient), `page`, `limit`. Returns `pagination.total`; see [List paging and search](#list-paging-and-search).

---

### Get Case
```
GET /api/v1/plugins/oncology/tumor-board/:id
```
**Permission:** `oncology.tumor_board.read`

---

### Create Case
```
POST /api/v1/plugins/oncology/tumor-board
```
**Permission:** `oncology.tumor_board.manage`

`cancerDiagnosisId` is **required**.

`attendees` is an array of `{ staffId?, role, specialty }`. `staffId` (a foundation staff id) records who attended. Older cases may have role and specialty only.

---

### Update Case
```
PUT /api/v1/plugins/oncology/tumor-board/:id
```
**Permission:** `oncology.tumor_board.manage`

`status: "completed"` needs `treatmentIntent`, `reviewOutcome` and `mdtRecommendation` on the case or in the
body. A completed case is locked: every later update returns `400` until it is reopened.

---

### Reopen Case
```
POST /api/v1/plugins/oncology/tumor-board/:id/reopen
```
**Permission:** `oncology.tumor_board.manage`

Body `{ reason }` (required). `completed → in_review`; the change is added to `status_history`.

---

## Oncology Care Plans

### List Care Plans
```
GET /api/v1/plugins/oncology/care-plans
```
**Permission:** `oncology.care_plan.read`

**Query params:** `patientId`, `status`, `treatmentIntent`, `cancerDiagnosisId`, `search` (plan number, patient, cancer type, primary site, notes), `page`, `limit`. Returns `pagination.total`; see [List paging and search](#list-paging-and-search).

Each plan carries `cancer_type`, `primary_site` and `patientDisplay`.

---

### Get Care Plan
```
GET /api/v1/plugins/oncology/care-plans/:id
```
**Permission:** `oncology.care_plan.read`

---

### Create Care Plan
```
POST /api/v1/plugins/oncology/care-plans
```
**Permission:** `oncology.care_plan.write`

Plan number is auto-generated: `OCP-YYYYMM-NNNNN` (sequential per tenant-month).

`cancerDiagnosisId` and `treatmentIntent` are **required**. A new plan is always a `draft`; any other `status`
returns `400`.

`plannedModalities` is an array of per-modality entries, each with its own schedule:
`{ modality, sequence, status, details?, startDate?, endDate?, plannedCycles?, cycleDurationDays?, plannedFractions?, protocolId?, protocolCode?, protocolName? }`.
The `protocol*` fields apply to the `chemotherapy` modality only and snapshot the chemo
protocol chosen at planning time; the frontend pre-populates this protocol when a chemo
order is created against the plan. Top-level `plannedCycles`/`cycleDurationDays` are
derived from the chemotherapy modality (kept for list views / backward compatibility).

---

### Update Care Plan
```
PUT /api/v1/plugins/oncology/care-plans/:id
```
**Permission:** `oncology.care_plan.write`

`status` may be `on_hold`, `active` (from `on_hold`), `completed` or `cancelled`; holding and cancelling need
`statusReason`. A draft cannot be made active here. Completed, cancelled and revised plans accept `notes` only.

---

### Approve Care Plan
```
POST /api/v1/plugins/oncology/care-plans/:id/approve
```
**Permission:** `oncology.care_plan.approve`

No body. Sets `status = 'active'`, records `approved_by` (the signed-in user from the JWT — any
`approvedBy` in the body is ignored) and `approved_at`. Only `draft` plans with at least one modality can be
approved.

---

### Revise Care Plan
```
POST /api/v1/plugins/oncology/care-plans/:id/revise
```
**Permission:** `oncology.care_plan.write`

Creates a new version with incremented `version` number and sets `parent_plan_id` to the previous plan. The previous plan is set to `status = 'revised'`.

---

## Chemo Protocols (Phase 2)

### List Protocols
```
GET /api/v1/plugins/oncology/protocols?cancerType=&search=&includeInactive=&page=1&limit=20
```
**Permission:** `oncology.chemo_protocol.read`

Active protocols only unless `includeInactive=true`. `search` matches code, name and cancer type.
Returns `pagination.total`; see [List paging and search](#list-paging-and-search).

Every protocol in the response carries `phases` (see below) and `supportive_care`.

---

### Get Protocol
```
GET /api/v1/plugins/oncology/protocols/:id
```
**Permission:** `oncology.chemo_protocol.read`

Protocols saved before the phase model (stored `phases = []`) are returned with a
single synthesised phase named `Main` built from `regimen`, `total_cycles` and
`cycle_duration_days`. Synthesised phase/drug ids change per request until the
protocol is saved.

---

### Create Protocol
```
POST /api/v1/plugins/oncology/protocols
```
**Permission:** `oncology.chemo_protocol.write`

Required: `code`, `name`, `cancerType`, `intent`, and `phases` (preferred) — or the legacy
`regimen` (≥1 drug) + `totalCycles` + `cycleDurationDays`.

#### Phase-based regimen (`phases`)

`phases` is an ordered array; cycles run phase after phase (phase 2 starts at the cycle after
phase 1's last cycle).

```jsonc
[
  {
    "id": "uuid",                 // optional on write; generated if missing
    "name": "AC",
    "cycles": 4,                  // integer ≥ 1
    "cycleDurationDays": 14,      // integer ≥ 1
    "notes": "optional",
    "drugs": [
      {
        "id": "uuid",
        "drug": "Doxorubicin",
        "dose": 60, "unit": "mg/m²", "route": "IV",
        "days": [1],              // cycle days, each ≤ cycleDurationDays
        "doseFormula": "bsa",     // optional; must match the unit (/m² bsa, /kg weight, AUC auc, else fixed)
        "dosesPerDay": 1,         // optional: 1, 2, 3, 4 or 6; dose and maxDose are per administration
        "infusionDurationMin": 15, "diluent": "NS 100 mL",
        "maxDose": 120,           // optional cap per administration, in the unit given (mg, units)
        "doseLevels": [{ "level": -1, "dose": 50 }],
        "overrides": [            // optional cycle-specific changes
          { "cycles": [1], "dose": 8, "days": [1, 8], "infusionDurationMin": 90, "omit": false, "note": "loading dose" }
        ]
      }
    ]
  }
]
```

- `overrides[].cycles` are **phase-relative** (1 = first cycle of that phase) and must be within
  `1..cycles`. Later overrides win field-by-field; `omit: true` drops the drug for those cycles.
- When `phases` is sent, the server **derives** `regimen` (one entry per phase drug line, base
  dose, with a `phase` name), `total_cycles` (sum of phase cycles) and `cycle_duration_days`
  (first phase); any `regimen` / `totalCycles` / `cycleDurationDays` in the body are ignored.
- Validation failures return `400` with `{ message: "Invalid protocol phases", errors: string[] }`.

---

### Update Protocol
```
PUT /api/v1/plugins/oncology/protocols/:id
```
**Permission:** `oncology.chemo_protocol.write`

Partial update — only provided fields are changed. Sending `phases` replaces the whole regimen
and re-derives `regimen` / `total_cycles` / `cycle_duration_days`.

---

### Deactivate Protocol
```
PUT /api/v1/plugins/oncology/protocols/:id/deactivate
```
**Permission:** `oncology.chemo_protocol.write`

Soft-delete: sets `is_active = false`. Existing orders retain the protocol reference.

---

## Chemo Orders (Phase 2)

Status flow and safety rules (enforced server-side in `chemo-order-rules.ts`; violations return **400**
with the rule in `message`):

```
draft → pending → approved → verified → in_progress → completed
pending | approved | verified | in_progress → held → (resume) pending
draft | pending | approved | verified | held → cancelled
```

- **Separation of duties:** the approver must differ from the ordering provider; the verifier must
  differ from the approver. Every sign-off is attributed to the signed-in user, never to a body field.
- **Dual sign-off** (`oncology.chemo.require_dual_sign`, default `true`, resolved per tenant from
  foundation config; fails closed to `true` if foundation is unreachable): verification needs an
  independent `secondVerifiedBy` and administration can only start from `verified`. When `false`,
  the second verifier is optional and administration may start from `approved`.
- Every transition re-checks the status in its `UPDATE … WHERE status = …`; a concurrent change
  returns 400 "Order status changed; reload and try again".

### List Orders
```
GET /api/v1/plugins/oncology/orders?patientId=&status=&date=&cancerDiagnosisId=&search=&page=1&limit=20
```
**Permission:** `oncology.chemo_order.read`

`search` matches protocol name or code, cancer type and patient. Returns `pagination.total`; see
[List paging and search](#list-paging-and-search).

---

### Get Order
```
GET /api/v1/plugins/oncology/orders/:id
```
**Permission:** `oncology.chemo_order.read`

Returns order with joined protocol and cancer diagnosis context.

For phased protocols, `protocol_regimen` holds only the drugs given in the order's
`cycle_number`, with that cycle's overrides applied (dose, days; omitted drugs removed), plus
`phase` / `phaseCycle` / `note` on each entry. `protocol_phases` carries the full phase list.
Legacy (unphased) protocols return the flat `regimen` unchanged.

`items` lists what is given on that day with the calculated doses, adjustments applied. On orders saved
before doses were stored it is calculated on reading and `items_recalculated` is `true`; `items_error` says
why when that is not possible.

---

### Preview Order Doses
```
POST /api/v1/plugins/oncology/orders/preview
```
**Permission:** `oncology.chemo_order.write`

Body: `protocolId`, `cycleNumber`, `dayNumber`, `weight`, `height` and/or `bsa`, `creatinineClearance?`,
`doseAdjustments?`. Saves nothing. Returns `{ items, bsa, problems }`; `problems` names each drug whose dose could
not be calculated.

---

### Create Order
```
POST /api/v1/plugins/oncology/orders
```
**Permission:** `oncology.chemo_order.write`

Required: `protocolId` (must be an active protocol), `patientId` or `cancerDiagnosisId`, `cycleNumber`,
`dayNumber` (positive integers), `scheduledDate`.

`status` may be omitted (→ `pending`) or `draft`; any other value is rejected. `ordering_provider` is
always the signed-in user — an `orderingProvider` in the body is ignored.

The server calculates the doses and stores them in `items`; doses in the body are ignored.
`doseAdjustments`: `[{ drug, adjustmentPercent (1–100), reason }]`. `400` when the cycle is past the
protocol's end, the protocol does not treat on that day, or (unless `draft`) a dose cannot be calculated.

---

### Submit Draft Order
```
POST /api/v1/plugins/oncology/orders/:id/submit
```
**Permission:** `oncology.chemo_order.write`

Transitions: `draft → pending`.

---

### Update Order
```
PUT /api/v1/plugins/oncology/orders/:id
```
**Permission:** `oncology.chemo_order.write`

Only allowed when `status = pending | draft`. Changed measurements, cycle, day or adjustments recalculate the
doses and clear `bsaVerified` and `doseVerified`. An order from a schedule keeps its cycle, day and date. Use this to complete `preChemoChecklist` on orders created
from a treatment schedule day (they start with an empty checklist).

---

### Approve Order
```
POST /api/v1/plugins/oncology/orders/:id/approve
```
**Permission:** `oncology.chemo_order.approve`

Transitions: `pending → approved`. Records `approved_by` (from JWT) and `approved_at`.

Rejected when:
- the signed-in user is the order's `ordering_provider` (no self-approval);
- `pre_chemo_checklist` does not have `true` for all of `consentDocumented`, `allergiesReviewed`,
  `labsReviewed`, `labsWithinRange`, `bsaVerified`, `doseVerified` (`premedicationsOrdered` is optional).

---

### Verify Order
```
POST /api/v1/plugins/oncology/orders/:id/verify
```
**Permission:** `oncology.chemo_order.verify`

Transitions: `approved → verified`. Body: `{ secondVerifiedBy?, nurseVerificationChecklist?, drugPreparationDetails? }`.
`verified_by` is the signed-in user.

- `drugPreparationDetails` needs, for every drug, `preparedBy`, `preparedAt`, `lotNumber` and an `expiryDate`
  that has not passed; `nurseVerificationChecklist` needs all nine checks.

- The verifier cannot be the approver.
- `secondVerifiedBy` must be a **user id** (UUID) different from the verifier. Under dual sign-off it is
  required and must also differ from the approver and the ordering provider.

---

### Start Administration
```
POST /api/v1/plugins/oncology/orders/:id/start
```
**Permission:** `oncology.chemo_order.administer`

Transitions: `verified → in_progress` (dual sign-off on, and a `second_verified_by` must be recorded) or
`approved | verified → in_progress` (dual sign-off off). Records `administered_by` (from JWT) and
`administered_at = NOW()`.

---

### Complete Administration
```
POST /api/v1/plugins/oncology/orders/:id/complete
```
**Permission:** `oncology.chemo_order.administer`

Transitions: `in_progress → completed`. Body: `{ administrationDetails, adverseReactions, notes? }`.

`administrationDetails`: one row per drug with `startedAt`, `completedAt` and `actualDose`, or `stoppedAt`,
`stopReason` and the dose given so far. `400` lists every drug with something missing.

`adverseReactions`: array of `{ drug, ctcaeGrade (1-5), type, onsetTime, description }`.

---

### Hold Order
```
POST /api/v1/plugins/oncology/orders/:id/hold
```
**Permission:** `oncology.chemo_order.write`

Transitions `pending | approved | verified | in_progress → held`. Body: `{ reason }` (required). A linked treatment
day becomes `held`.

---

### Resume Order
```
POST /api/v1/plugins/oncology/orders/:id/resume
```
**Permission:** `oncology.chemo_order.write`

Transitions `held → pending`. Body: `{ reason }` (required). Clears `approved_*`, `verified_*`,
`second_verified_by` and `administered_*`, so the order must be approved and verified again. A linked
treatment day goes back to `ordered`. Logs a `chemo_resumed` timeline event.

---

### Cancel Order
```
POST /api/v1/plugins/oncology/orders/:id/cancel
```
**Permission:** `oncology.chemo_order.write`

Transitions `draft | pending | approved | verified | held → cancelled`. Body: `{ reason }` (required). An
`in_progress` order must be held first; `completed` and `cancelled` orders cannot be cancelled.

---

## Treatment Schedules

Patient schedules generated from a phased protocol. Read endpoints need
`oncology.chemo_order.read`; write endpoints need `oncology.chemo_order.write`. Shapes and
behaviour: [ONCOLOGY-PLUGIN — Patient treatment schedule](../features/oncology/ONCOLOGY-PLUGIN.md#patient-treatment-schedule--treatment_plans-treatment_cycles-treatment_days).

### List Treatment Plans
```
GET /api/v1/plugins/oncology/treatment-plans?patientId=&carePlanId=&cancerDiagnosisId=&status=&search=&page=1&limit=20
```
Paged summaries (see [List paging and search](#list-paging-and-search); before Nov 2026 this
returned up to 200 rows with no paging). `search` matches patient, protocol code or name and
cancer type. Each row has protocol code/name, `start_date`, `end_date`, `next_date`, `total_cycles`,
`completed_cycles`, `current_cycle` (first cycle not yet completed, null when all are done),
`total_days`, `given_days`, `status`, `patientDisplay`.

### Get Treatment Plan
```
GET /api/v1/plugins/oncology/treatment-plans/:id
```
Plan with `protocol_snapshot`, measurements, `patientDisplay`, `cycles[]` and `days[]` (each day
with `items[]`, `chemo_order_id`, `order_status`).

### Create Treatment Plan
```
POST /api/v1/plugins/oncology/treatment-plans
```
Body: `oncologyCarePlanId` (or `patientId` + `cancerDiagnosisId`), `protocolId`, `startDate`
(C1D1, `YYYY-MM-DD`), `heightCm` + `weightKg` (or `bsa`), optional `creatinineClearance`
(required in practice for `auc` drugs — otherwise those items carry a warning and no dose),
`notes`. The care plan must be active and have no running schedule; its planned number of cycles limits the
schedule. Returns the full plan (201).

### Update Treatment Plan
```
PUT /api/v1/plugins/oncology/treatment-plans/:id
```
`status` (active | on_hold | completed | cancelled), `statusReason` (required to hold or cancel), `notes`, and/or
`heightCm`, `weightKg`, `bsa`, `creatinineClearance` — changed measurements re-dose days not yet given and
orders not yet approved. Completed and cancelled schedules cannot be changed.

### Delay Cycle
```
POST /api/v1/plugins/oncology/treatment-plans/:id/cycles/:cycleNumber/delay
```
Body `{ days: 1–90, reason? }`. Moves the cycle and all later cycles. `400` if any of those days
is already ordered or given.

### Set Cycle Dose Level
```
PUT /api/v1/plugins/oncology/treatment-plans/:id/cycles/:cycleNumber/dose-level
```
Body `{ doseLevel: 0 | -1 | -2 | -3, applyToLaterCycles?: boolean }`. Re-doses open days.

### List Treatment Days (worklist)
```
GET /api/v1/plugins/oncology/treatment-days?date=YYYY-MM-DD
GET /api/v1/plugins/oncology/treatment-days?from=YYYY-MM-DD&to=YYYY-MM-DD&status=
```
Days across patients (range ≤ 62 days; skipped/cancelled excluded unless `status` is given), with
patient, protocol, phase (`phase_index`, `phase_name`), dose level and order status. Only
active / on-hold plans. `phase_index` lets the worklist colour a phase the same way as the plan's
cycle cards. When the day has an order, rows also carry `labs_reviewed` and `labs_within_range`
(from the order's pre-chemo checklist) and `order_administered_at`. The day-care board uses them.

### Update Treatment Day
```
PUT /api/v1/plugins/oncology/treatment-days/:id
```
`status` (planned | held | skipped | cancelled), `reason` (required except for `planned`), `notes`. Refused while the day has an
ordered/given chemo order — change the order instead.

### Create Order for Day
```
POST /api/v1/plugins/oncology/treatment-days/:id/order
```
Creates the chemo order from the plan (cycle, day, date, BSA/weight/height/CrCl, dose-level
`doseAdjustments`) and marks the day `ordered`. Returns `{ order, plan }` (201). Order
completion / hold / cancel update the day (`given` / `held` / back to `planned`).

---

## Radiation Therapy

Read endpoints need `oncology.radiation.read`, write endpoints `oncology.radiation.write`, approvals
`oncology.radiation.approve` and delivery `oncology.radiation.deliver`. Broken rules return **400** with the
reason in `message`. Status flow and rules: [ONCOLOGY-PLUGIN — Radiation Therapy](../features/oncology/ONCOLOGY-PLUGIN.md#radiation-therapy).

| Endpoint | Notes |
|---|---|
| `GET /radiation/prescriptions` | Paged; `patientId`, `status`, `search` |
| `GET /radiation/prescriptions/:id` | |
| `POST /radiation/prescriptions` | Always creates a `DRAFT`. Required: `cancerProfileId` (the diagnosis), `treatmentIntent`, `modality`, `treatmentSiteId`, `laterality` for paired sites, `totalDoseGy`, `dosePerFractionGy`, `plannedStartDate`. `encounterId` is optional and must be the patient's. `plannedFractions` must agree with the doses. `schedulePattern` as below |
| `PUT /radiation/prescriptions/:id` | Drafts only. `{ status: "CANCELLED", statusReason }` cancels; no other status can be set here |
| `POST /radiation/prescriptions/:id/approve` | `DRAFT → APPROVED`; not by the prescriber |
| `POST /radiation/prescriptions/:id/activate` | `APPROVED → ACTIVE`; needs a completed simulation, an approved plan and every fraction scheduled |
| `GET /radiation/prescriptions/:id/simulations`, `POST /radiation/simulations`, `GET` / `PUT /radiation/simulations/:id` | |
| `GET` / `POST /radiation/plans`, `GET` / `PUT /radiation/plans/:id` | An approved plan is locked except for machine and notes |
| `POST /radiation/plans/:id/approve` | Needs contouring and physics QA completed |
| `GET /radiation/plans/:planId/fractions` | |
| `POST /radiation/plans/:planId/fractions/bulk` | `{ startDate?, schedulePattern?, treatmentMachine? }`. Schedules every fraction still needed. `fractionCount` and `dosePerFractionGy` may be sent but must match the prescription |
| `PUT /radiation/fractions/:id` | `{ plannedDate }` moves an open fraction (at most two a day). Doses and delivery cannot be set here |
| `POST /radiation/fractions/:id/deliver` | `{ actualDate?, deliveredDoseGy?, treatmentMachine?, doseVarianceReason? }`; the reason is required when the dose differs from the planned dose. Refused above the prescribed total, or within the minimum gap (`minGapHours`, 6 by default) of another delivered fraction |
| `POST /radiation/fractions/:id/miss` | `{ reason, makeUp?: "append" \| "date" \| "none", date? }` → `{ fraction, replacement, plannedEndDate }` |
| `GET /radiation/prescriptions/:id/reviews`, `POST /radiation/reviews`, `GET` / `PUT /radiation/reviews/:id` | On-treatment reviews |
| `POST /radiation/completions` | `prescriptionId`, `completionDate`, toxicity and follow-up text. Delivered dose and fractions are added up by the server; `earlyCompletionReason` is required when they fall short |
| `GET /radiation/prescriptions/:id/completion` | |

`schedulePattern`: `{ pattern, everyNDays?, weekdays?, minGapHours?, holidays? }`, where `pattern` is `weekdays`
(default), `twice_daily`, `alternate_days`, `every_n_days` or `selected_weekdays` (`weekdays`: 0 = Sunday), and
`holidays` lists `YYYY-MM-DD` dates to skip.

---

## Common Error Responses

| Status | Cause |
|--------|-------|
| 400 | Missing required header (`x-tenant-id`, `x-user-id`, `x-facility-id`) or invalid UUID format |
| 401 | Missing or expired JWT |
| 403 | Plugin not enabled (`feature.nav.oncology = false`) or user missing required permission |
| 404 | Record not found (Prisma P2025) |
| 409 | Unique constraint violation (Prisma P2002) |
| 500 | Unexpected server error |

---

## Notes

- All endpoints use `@PluginController('oncology')` which sets the controller path to `plugins/oncology` (no `api/v1` prefix). NestJS's global prefix `api/v1` (set in `main.ts`) is prepended automatically, resulting in the final path `/api/v1/plugins/oncology/...`. Never include `api/v1` in the controller path — it would produce a double-prefix (`/api/v1/api/v1/...`) and a 404. See [DUPLICATE-V1-PATH-FIX.md](../troubleshooting/DUPLICATE-V1-PATH-FIX.md).
- All database queries use `$queryRawUnsafe()` with the `plugin_oncology` schema prefix. There are no cross-schema Prisma relations to the core clinical schema.
- Tenant context is resolved from `AsyncLocalStorage` via `RequestContext.getStore()` — never passed explicitly in service method calls.
- `diagnosedBy` / `createdBy` fields are resolved from `RequestContext.getUserId()` — the frontend never sends these fields.
- All approver / signer fields are resolved from the JWT user the same way: chemo `ordering_provider`,
  `approved_by`, `verified_by`, `administered_by`; care plan `approved_by`; radiation prescription and
  radiation plan `approved_by`. `POST /radiation/prescriptions/:id/approve` records `approved_by` /
  `approved_at` and leaves the original `prescribed_by` / `prescribed_at` unchanged.
