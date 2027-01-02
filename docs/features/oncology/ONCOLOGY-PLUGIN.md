# Oncology Plugin

**Plugin ID:** `oncology`  
**Schema:** `plugin_oncology`  
**Target service:** `clinical` (port 3011)  
**Phase:** Phase 2 complete — Registry / Core EMR + Chemotherapy Module  
**Data model reference:** [FHIR mCODE (Minimal Common Oncology Data Elements)](https://confluence.hl7.org/display/COD/mCODE)

---

## Clinical Workflow

The oncology plugin follows the correct clinical sequence. Each step is a prerequisite for the next:

```
CancerDiagnosis  →  TumorStaging  →  TumorBoardCase  →  OncologyCarePlan
     (anchor)         (staging)         (MDT review)       (treatment plan)
        ↓
  Phase 2: Chemotherapy (ChemoProtocol → TreatmentPlan schedule → ChemoOrder per treatment day)
        ↓
  Phase 3: Radiation Therapy
```

All staging, tumor board, and care plan records link back to a `CancerDiagnosis` as the anchor record. A patient may have multiple diagnoses (e.g., a second primary or a recurrence tracked separately).

### Registry candidate queue — how patients enter the registry

Patients normally enter the registry from the **candidate queue** (Registry → **Candidates** tab), not from a blank form. The queue is built by the system from finalised clinical results; a clinician reviews each candidate and either adds the patient or dismisses the finding.

```
Finalised result (last 180 days, tenant-scoped)        Evidence strength
  pathology_reports  diagnosis/comment = malignancy  →  high   ("Confirmed")
  encounter_diagnoses ICD-10 C00–C97 / D00–D09        →  high   ("Confirmed")
  imaging_reports    impression/findings suspicious  →  medium ("Suspected")
                     (BI-RADS 4–6, LI-RADS 5/M, PI-RADS 4–5, Lung-RADS 4, O-RADS 4–5, TI-RADS 5, "suspicious for malignancy")
  lab_result_items   abnormal Oncology-category marker →  low  ("Indicative")
        ↓ grouped per patient (strength = strongest evidence)
  excluded: patient already has a cancer_diagnoses row; result already in registry_candidate_decisions
        ↓
  Candidates tab → Add to Registry (pre-filled form, results linked)  |  Dismiss (reason required)
```

- **Computed on read.** `GET /registry/candidates` runs the queries each time; there is no background job. Rules live in `backend/src/registry-candidates.ts` (pure, unit-tested). Text matching is clause by clause: a clause with a negation before the term ("negative for malignancy", "no evidence of metastatic disease") does not count.
- **Pre-filled registration.** *Add to Registry* opens `/oncology/registry/new?patientId=…`: the patient is preselected, the source results are shown, the diagnosis date is the earliest confirming result (else the earliest result), a coded C/D0 diagnosis fills the ICD-10 code, and verification status defaults to *Provisional* when there is no confirming result. Saving sends `candidateSources`, which are recorded as `added` with the new diagnosis id.
- **Open the source report.** Each result's title on a candidate card (and on the pre-filled registry form) links to its report: pathology and tumour markers open the lab result page, imaging the imaging result page. Coded diagnoses have no report and no link. The Lab Results list shows one day at a time, so this link (or the patient's own results) is the quickest way to an older report.
- **Dismissal is per result.** Dismissing records each shown result as `dismissed` with the reason. A *new* qualifying result for the same patient brings them back.
- **Already-registered patients never appear.** A second primary or recurrence for a registered patient is added from that patient's registry entry.
- **Manual entry** stays available as **Add Manually** (e.g. a patient referred with an outside biopsy that is not in the system).
- This is a worklist aid, not a diagnosis: the queue never registers anyone by itself.
- **Planned (proposed, not built):** decision audit metadata (rule id and version, a snapshot of the evidence, reason codes) and an advisory AI assist for triage labels and registry prefill. See [ADR-0019](../../ADR/ADR-0019-registry-candidate-audit-and-ai-assist.md).

---

## Navigation

| Nav Item          | Route                         | Description                                       |
|-------------------|-------------------------------|---------------------------------------------------|
| Oncology Dashboard | `/oncology/dashboard`        | Population health tab (default): incidence, age/gender, stage at diagnosis, time to treatment, outcomes, geography, screenable cancers (`GET /dashboard/population`). Operations tab (`?view=operations`): the day's chemo/day-care/RT work, approvals waiting, caseload and pathway gaps (`GET /dashboard`) |
| Oncology Registry | `/oncology/registry`          | **Registered** tab: all cancer patients with diagnosis summary. **Candidates** tab: system-generated queue of unregistered patients whose results suggest cancer (see [candidate queue](#registry-candidate-queue--how-patients-enter-the-registry)) |
| Tumor Staging     | `/oncology/staging`           | Staging records across patients                   |
| Tumor Board       | `/oncology/tumor-board`       | MDT case reviews and decisions                    |
| Care Plans        | `/oncology/care-plans`        | Treatment plans linked to diagnoses               |
| Chemo Protocols   | `/oncology/protocols`         | Reusable protocol templates (Phase 2)             |
| Chemo Orders      | `/oncology/orders`            | Per-patient chemotherapy orders (Phase 2)         |
| Treatment Schedules | `/oncology/treatment-plans` | Patient schedules generated from a protocol — cycles, dates, doses |
| Day-care Worklist | `/oncology/day-care`          | All patients due on a date: administration sheets + pharmacy prep |
| Cancer Timeline   | `/oncology/timeline/:patientId` | One patient's journey: a **Treatment journey** swimlane chart (diagnosis & planning, surgery, chemotherapy, radiotherapy, response; courses as bars with a tick per cycle, held cycles amber; today marked) above a feed that opens at **Today** (with a compact **Coming up** list of events on later days, soonest first) and then runs **newest to oldest** under month headings; anything dated today counts as today, not upcoming, each with its day since diagnosis. Category chips filter both; From/To dates filter on the server (`GET /timeline/:patientId`) |

### Patient cancer cockpit

`/oncology/registry/:patientId` (opened by clicking a registry row) is the patient's oncology overview:

- **Header:** name, MRN, age and sex, cancer type, stage and treatment intent. Links go to the active treatment schedule, the care plan and the timeline.
- **Disease overview:**
  - *Diagnosis:* site, histology, grade, ICD and morphology codes, and biomarkers.
  - *Stage:* stage group with an I–IV meter, TNM boxes and the staging basis.
  - *Status:* clinical and metastatic status, ECOG, intent, and the care plan's steps with their progress.
- **Treatment journey:** one lane per modality on a shared time axis.
  - Surgery comes from OT bookings, chemotherapy from treatment schedules (filled by cycles completed), and radiotherapy from prescriptions (filled by fractions delivered, from the list endpoint's `delivered_fractions`).
  - Endocrine and targeted therapy come from the care plan and run open-ended.
  - Diagnosis and tumour-board markers sit on the axis, with a today line. Hovering or focusing a bar shows its details.
- **Tumour markers:** one chart per marker from `GET /registry/:patientId/labs/history`. Different units are never put on one axis. Each chart shows the upper limit of normal dashed and chemotherapy/radiotherapy periods shaded, with the latest value, a normal/above flag, change from peak and a value table.
- **Next up:** upcoming chemo days, radiotherapy fractions or start, surgery, tumour boards and care-plan milestones, soonest first.
- **History:** staging, tumour-board decisions, surgical history and care plans.

The primary diagnosis is the active one, else the first. Staging and care plans are taken from that diagnosis.

---

## Data Model

All tables live in the `plugin_oncology` PostgreSQL schema within the clinical database. Tenant isolation is enforced via `tenant_id` on every table.

### `cancer_diagnoses` — Anchor Record

Every oncology patient starts here. Maps to FHIR mCODE `PrimaryCancerCondition`.

| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID PK | |
| `tenant_id` | UUID | Tenant isolation |
| `patient_id` | UUID | Soft FK to core `patients` |
| `encounter_id` | UUID? | Encounter where diagnosed |
| `encounter_diagnosis_id` | UUID? | Soft FK to core `encounter_diagnoses` |
| `cancer_type` | VARCHAR(200) | e.g. "Breast Cancer" |
| `primary_site` | VARCHAR(200) | ICD-O-3 topography text |
| `primary_site_code` | VARCHAR(20)? | ICD-O-3 code e.g. C50.9 |
| `laterality` | VARCHAR(20)? | left, right, bilateral, not_applicable |
| `histology_morphology` | VARCHAR(200)? | ICD-O-3 morphology text |
| `morphology_code` | VARCHAR(20)? | ICD-O-3 code e.g. 8500/3 |
| `icd_code` | VARCHAR(20)? | ICD-10 for billing |
| `snomed_code` | VARCHAR(20)? | SNOMED CT concept |
| `diagnosis_date` | DATE | |
| `clinical_status` | VARCHAR(30) | active, remission, recurrence, relapsed, resolved |
| `verification_status` | VARCHAR(30) | provisional, differential, confirmed, refuted |
| `grade` | VARCHAR(50)? | G1–G4, GX |
| `metastatic_status` | VARCHAR(20) | localized, regional, distant, unknown |
| `is_recurrence` | BOOLEAN | default false |
| `biomarkers` | JSONB | { ER, PR, HER2, Ki67, PDL1, EGFR, ALK, … } |
| `ecog_at_diagnosis` | INT? | 0–5 performance status |
| `diagnosed_by` | UUID | Provider user ID (from JWT context) |
| `notes` | TEXT? | |

**Relations:** → `tumor_stagings[]`, `tumor_board_cases[]`, `oncology_care_plans[]`, `chemo_orders[]`

### `registry_candidate_decisions`

What a clinician did with one piece of candidate-queue evidence, so it leaves the queue. The queue itself is not stored.

| Column | Type | Notes |
|--------|------|-------|
| `patient_id` | UUID | |
| `source_type` | VARCHAR(30) | `pathology` \| `imaging` \| `diagnosis` \| `tumor_marker` |
| `source_id` | UUID | `pathology_reports.id` \| `imaging_reports.id` \| `encounter_diagnoses.id` \| `lab_result_items.id` |
| `decision` | VARCHAR(20) | `added` \| `dismissed` |
| `reason` | TEXT? | Required for `dismissed` |
| `cancer_diagnosis_id` | UUID? | Set for `added` |
| `decided_by`, `decided_at` | | Audit |

Unique on `(tenant_id, source_type, source_id)`; a later decision on the same result overwrites the earlier one. Created by `npm run db:push` in `plugins/oncology` (no migration file).

### `tumor_staging`

| Key addition | Notes |
|---|---|
| `cancer_diagnosis_id` | Required FK to `cancer_diagnoses` |
| `staging_system` | One code per system (`AJCC TNM`, `UICC TNM`, `FIGO`, `Lugano`, `Ann Arbor`, `Rai`, `Binet`, `R-ISS`, `ELN`, …); only systems used for the cancer type are accepted |
| `staging_edition` | e.g. `8th`; required for TNM and FIGO |
| `staging_type` | clinical, pathological, restaging, recurrence |
| `t_category`, `n_category`, `m_category` | Stored without the letter (`3`, `1a`, `is`, `X`); `cT3` and `T3` are converted |
| `stage_override_reason` | Why a stage group that contradicts T/N/M was accepted |

The rules are in `backend/src/staging-rules.ts`. They reject invalid codes, and stop impossible
combinations (M1 below stage IV, in-situ disease above stage 0, and similar) unless a reason is given.
There is **no stage lookup table**: the stage group is chosen by the clinician, not calculated from T, N
and M. AJCC tables are licensed content and would have to be supplied.

### `tumor_board_cases`

| Key addition | Notes |
|---|---|
| `cancer_diagnosis_id` | Required FK to `cancer_diagnoses` |
| `mdt_recommendation` | Replaces old `recommendation` field |
| `treatment_intent` | curative, adjuvant, neoadjuvant, palliative, surveillance |
| `recommended_pathway` | JSONB — ordered list of `{ modality, sequence, details }` |
| `review_outcome` | approved, deferred_for_more_info, second_opinion, clinical_trial |
| `molecular_profile` | TEXT — genomic/molecular findings |
| `status_history` | JSONB — `[{ from, to, reason, by, at }]` |

A case can be completed only with a treatment intent, outcome and recommendation. It is then locked;
`POST /tumor-board/:id/reopen` with a reason returns it to `in_review`. Completing it again amends the
decision event on the timeline instead of adding a second one.

### `oncology_care_plans`

Treatment plan originating from tumor board or direct oncologist decision.

| Column | Type | Notes |
|--------|------|-------|
| `plan_number` | VARCHAR(50) | Auto-generated: `OCP-YYYYMM-NNNNN` |
| `version` | INT | Increments on revision; default 1 |
| `parent_plan_id` | UUID? | Previous version for revised plans |
| `treatment_intent` | VARCHAR(50) | curative, adjuvant, neoadjuvant, palliative, surveillance, supportive |
| `oncology_subspecialty` | VARCHAR(50)? | medical_oncology, surgical_oncology, radiation_oncology, hemato_oncology, gynec_oncology |
| `planned_modalities` | JSONB | Array of `{ modality, sequence, status, details, startDate, endDate, plannedCycles?, cycleDurationDays?, plannedFractions?, protocolId?, protocolCode?, protocolName? }` — each modality carries its own schedule; `protocol*` fields (chemotherapy only) snapshot the chemo protocol chosen at planning time and pre-populate the protocol on new chemo orders linked to the plan. Plan-level `planned_cycles`/`cycle_duration_days` are derived from the chemotherapy modality for list views. |
| `status` | VARCHAR(30) | draft, active, on_hold, completed, cancelled, revised |
| `approved_by` | UUID? | Provider who approved |
| `approved_at` | TIMESTAMPTZ? | |
| `status_history` | JSONB | `[{ from, to, reason, by, at }]` |

A new plan is always a `draft`, and **only approval makes it `active`**. After that: active ↔ on_hold,
active or on_hold → completed or cancelled; holding and cancelling need a reason. Completed, cancelled and
revised plans accept notes only. `start_date` / `end_date` follow the modality dates when those are set.
Anyone with `oncology.care_plan.approve` can approve, including the author; there is no separate
"submitted" step.

### `chemo_protocols`

Reusable protocol templates. Unique per `(tenant_id, code)`.

| Column | Type | Notes |
|--------|------|-------|
| `code` | VARCHAR(50) | Unique per tenant: FOLFOX, CHOP, AC-T, etc. |
| `name` | VARCHAR(200) | Full protocol name |
| `cancer_type` | VARCHAR(200) | Target cancer type |
| `intent` | VARCHAR(50) | curative, adjuvant, neoadjuvant, palliative |
| `phases` | JSONB | **Source of truth (schema v2).** Ordered phases `{ id, name, cycles, cycleDurationDays, drugs[] }`; each drug line `{ id, drug, dose, unit, route, days[], doseFormula, dosesPerDay?, infusionDurationMin?, diluent?, maxDose?, doseLevels?[], overrides?[] }`. `[]` on rows saved before v2 — the API reads those as one `Main` phase. Shape and rules: [API — Phase-based regimen](../../api/ONCOLOGY-API-ENDPOINTS.md#phase-based-regimen-phases) |
| `regimen` | JSONB | Derived from `phases` on save (one entry per phase drug line, base dose, `phase` name) — kept for legacy readers. Array of `{ drug, dose, unit, route, day, doseFormula, infusionDurationMin, diluent, phase? }` |
| `total_cycles` | INT | Derived: sum of phase cycles |
| `cycle_duration_days` | INT | Derived: first phase's cycle length |
| `premedications` | JSONB | Antiemetics, steroids, H2 blockers |
| `hydration` | JSONB | Array of `{ fluid, ratePerHour, durationHours, timing }` |
| `lab_prerequisites` | JSONB | Array of `{ test, parameter, minValue, unit, timing }` — e.g. ANC ≥ 1500 |
| `emetogenic_risk` | VARCHAR(20)? | minimal, low, moderate, high |
| `dose_formula` | VARCHAR(10) | bsa (default), weight, fixed — protocol-level default |
| `supportiveCare` | JSONB | G-CSF, growth factors, etc. Column is camel-cased (no `@map`); the API exposes it as `supportive_care` |
| `is_active` | BOOLEAN | Soft-delete; existing orders retain reference |

#### Phase-based regimens

A protocol is an ordered list of **phases**: blocks of identical cycles, each with its own cycle
count, cycle length and drugs. Cycles are numbered continuously across phases. Examples:
AC-T = `AC` × 4 (q14d) → `Paclitaxel` × 4 (q14d); TCH = `TCH` × 6 (q21d) → `Trastuzumab
maintenance` × 11.

- **Cycle-specific changes** are sparse overrides on a drug line (dose, days, infusion time, omit, note), keyed by
  the cycle number *within the phase*, so changing an earlier phase's cycle count doesn't move them.
  Example: trastuzumab 6 mg/kg with a cycle-1 override of 8 mg/kg (loading).
- **Dose levels** (DL−1, DL−2) are stored per drug line for later use at order time.
- **The unit decides the calculation** (`backend/src/dosing.ts`): `…/m²` by BSA, `…/kg` by weight, `AUC` by
  Calvert, a plain unit as a fixed dose. A `doseFormula` that disagrees with the unit is rejected, as is an
  unknown unit.
- **`dosesPerDay`** (1, 2, 3, 4 or 6): `dose` and `maxDose` are per administration; the daily dose is
  `dose × dosesPerDay`. Capecitabine 1250 mg/m² twice daily is `dose: 1250, dosesPerDay: 2`.
- **Builder UI** (new/edit protocol): phase cards, a drug × cycle **matrix** (click a cell to change
  that one cycle; changed cells are highlighted) and a **day-by-day schedule preview** (treatment
  day, week, `C{n} D{d}`, optional sample start date that flags weekends). The preview is not a
  patient schedule; that is made when a [treatment schedule](#patient-treatment-schedule--treatment_plans-treatment_cycles-treatment_days) starts.
- **Orders:** the server calculates the doses (see `items` under [`chemo_orders`](#chemo_orders)); the
  new-order form shows them through `POST /orders/preview`.
- **Schema change:** `phases JSONB NOT NULL DEFAULT '[]'` — apply with the plugin `prisma db push`
  (see [PLUGIN-DEVELOPMENT](../../development/PLUGIN-DEVELOPMENT.md)). Existing rows need no data
  migration; they are read as one phase and written as v2 on the next save.

### `chemo_orders`

Per-patient order instance derived from a protocol. Status workflow and the safety rules on each transition are described in [Phase 2 Chemo Workflow](#phase-2-chemo-workflow-ascoons-safety-standards).

| Column | Type | Notes |
|--------|------|-------|
| `protocol_id` | UUID | FK to `chemo_protocols` |
| `patient_id` | UUID | |
| `cancer_diagnosis_id` | UUID? | Soft FK to `cancer_diagnoses` |
| `oncology_care_plan_id` | UUID? | Soft FK to `oncology_care_plans` |
| `cycle_number` | INT | |
| `day_number` | INT | Day within cycle; the protocol must treat on that day |
| `treatment_plan_id` | UUID? | Set when the order came from a treatment schedule day |
| `items` | JSONB | What is given that day with calculated doses (same shape as `treatment_days.items`). Calculated by the server on save, fixed once approved. Empty on orders saved before the column existed: those are calculated when read and returned with `items_recalculated: true` |
| `scheduled_date` | DATE | |
| `weight_kg` | DECIMAL? | Patient biometric at time of order |
| `height_cm` | DECIMAL? | |
| `bsa` | DECIMAL? | Body surface area (auto-calculated: √(H×W/3600)) |
| `creatinine_clearance` | DECIMAL? | mL/min |
| `hepatic_adjustment_grade` | VARCHAR(10)? | normal, child_a, child_b, child_c |
| `renal_adjustment_grade` | VARCHAR(10)? | normal, mild, moderate, severe |
| `dose_adjustments` | JSONB | Per-drug adjustments with reason: 1–100 %, applied to `items` |
| `pre_chemo_checklist` | JSONB | Consent, allergy review, lab review checkboxes + dates |
| `ordering_provider` | UUID | Signed-in user who created the order (never client-supplied) |
| `approved_by` | UUID? | Pharmacist / second-physician sign-off |
| `approved_at` | TIMESTAMPTZ? | |
| `verified_by` | UUID? | First nurse verification |
| `verified_at` | TIMESTAMPTZ? | |
| `second_verified_by` | UUID? | Independent second verifier (user id); required under dual sign-off |
| `administered_by` | UUID? | Nurse who administered |
| `administered_at` | TIMESTAMPTZ? | |
| `adverse_reactions` | JSONB | Array of `{ drug, ctcaeGrade, type, onsetTime, description }` |
| `administration_details` | JSONB | Per-drug: `[{ drug, sequence, startedAt, completedAt, stoppedAt, stopReason, pauses[], plannedDose, actualDose, doseUnit, ratePerHour, accessSite }]`. `sequence` tells two lines of the same drug apart (fluorouracil bolus and infusion) |

### Patient treatment schedule — `treatment_plans`, `treatment_cycles`, `treatment_days`

A **treatment plan** is the dated schedule for one patient, generated from a phased protocol
when treatment starts (`POST /treatment-plans`, usually from a care plan's chemotherapy
modality). The protocol is snapshotted, so later protocol edits do not change running plans.

| Table | Key columns | Notes |
|-------|-------------|-------|
| `treatment_plans` | `patient_id`, `cancer_diagnosis_id`, `oncology_care_plan_id?`, `protocol_id`, `protocol_snapshot`, `start_date`, `height_cm`, `weight_kg`, `bsa`, `creatinine_clearance`, `status` | `status`: active, on_hold, completed, cancelled |
| `treatment_cycles` | `cycle_number`, `phase_index`, `phase_name`, `phase_cycle`, `planned_start_date`, `dose_level`, `delay_days`, `delay_reason` | One row per cycle; unique `(treatment_plan_id, cycle_number)` |
| `treatment_days` | `cycle_number`, `cycle_day`, `scheduled_date`, `status`, `items`, `chemo_order_id?` | One row per day that has a drug. `status`: planned, ordered, given, held, skipped, cancelled |

**Day items** (`items` JSONB, a snapshot rebuilt only while the day is open) list everything for
that day in order: `lab` checks (first treatment day of each cycle, from `lab_prerequisites`),
`premed` and `hydration` (from the protocol), `chemo` (drug, protocol dose, dose level, calculated
patient dose, route, infusion, diluent, warnings) and `supportive` care (first day of cycle).

**Dosing:** BSA by Mosteller; `bsa` × m², `weight` × kg, `fixed` as written, `auc` by Calvert
(AUC × (CrCl + 25), CrCl capped at 125 mL/min — needs CrCl). Doses are whole numbers from 100, one
decimal from 1 and two decimals below 1. `maxDose` caps each administration. A cycle
dose level (−1, −2) uses the drug line's predefined `doseLevels`. A drug with no dose levels at
all is not reduced (e.g. trastuzumab); one that defines other levels but not the requested one
keeps the full dose and the item carries a warning.

**Behaviour:**
- **Number of cycles** comes from the care plan's chemotherapy modality when it asks for fewer than the
  protocol has. A care plan can have one running schedule at a time.
- **Delay a cycle** moves that cycle and every later one by N days (refused once any of those days
  is ordered or given); held orders move with their day. **Dose level** changes and **updated
  measurements** re-dose days not yet given and orders not yet approved; approved orders keep their doses.
- **Status:** active ↔ on_hold, active → completed (once no day is open), active or on_hold → cancelled. Holding holds the open
  orders too, and cancelling cancels them. Hold, cancel and skip need a reason (`status_reason`,
  `status_changed_by`, `status_changed_at` on the day). Orders cannot move forward while the schedule is
  not active. A cycle's status is worked out from its days.
- **Create order** on a day creates the `chemo_order` (cycle, day, date, BSA, weight, height, CrCl,
  dose-level `dose_adjustments`) and marks the day `ordered`. Completing the order marks the day
  `given`, holding it marks it `held`, cancelling it frees the day (`planned`, link removed).
- Hold / skip / restore a day directly while it has no order.
- Premedications and supportive care are still free text on the protocol, so they appear on every
  treatment day / first day of each cycle rather than against specific drugs or days.

**Screens:** `/oncology/treatment-plans` (list; `?carePlanId=` opens that care plan's current
schedule or starts one), `/oncology/treatment-plans/new` (care plan, protocol, C1D1 date, height,
weight, CrCl → preview → generate), `/oncology/treatment-plans/[id]` (cycle cards with delay and
dose level, day rows with day sheet and order actions), `/oncology/day-care` (date worklist:
a board, per-patient administration sheets with timed sequence, and a pharmacy prep table with
drug totals).

**Day-care board** (the worklist's first tab):

- **Summary:** patients today, done, infusing now, still to treat, labs to clear, and oral dispenses.
- **Where everyone is:** one lane per stage, worked out from the treatment day and its chemo order: to order (no order) → awaiting approval (pending/draft) → pharmacy check (approved) → ready to give (verified) → infusing (in progress) → done (given/completed), plus held. Each card shows the protocol and cycle/day, dose level, chair time or "Oral — dispense", and a lab gate from the order's pre-chemo checklist (labs OK / pending / out of range). Cards link to the order, or to the schedule when there is no order.
- **Chair plan:** a planned chair-by-time grid (units open 08:00, first chairs 08:30, close 18:00, 15-minute turnover). Chair time is infusion durations + hydration hours + 30 minutes for pre-meds + 15 minutes to settle.
  - Patients who are done or infusing are placed first, then the rest by stage, longest first, each in the first chair to free up.
  - The chair count starts at enough for ~85% use and can be changed.
  - Overruns past 18:00 are flagged, and a now line shows on today.
  - It is a planning aid: chairs are not stored.
- **Big screen:** shows the board full screen for a nurses'-station display, with larger type and a clock, refreshing every minute (`useTreatmentDays(…, refetchInterval)`). Where the browser refuses full screen, it fills the window instead. Esc or Exit closes it.

**Colour:** statuses (care plan, order, plan, day, radiation) render as tone badges from one
vocabulary in `frontend/src/plugins/oncology/lib/oncology-tone.ts`; care-plan modalities and
treatment intents each have their own tone; a protocol phase is coloured by its index (sky,
violet, emerald, orange, fuchsia — the same order as the builder's phase accents), on both the
cycle cards and the day-care worklist.

---

## Subspecialty Design

The plugin uses a **single plugin, workflow tags** approach rather than separate plugins per subspecialty.

- `CancerDiagnosis`, `TumorStaging`, and `TumorBoard` are shared across all oncology subspecialties
- Tumor Board is inherently multi-disciplinary (medical + surgical + radiation + pathology attend the same meeting)
- The existing `Department` model allows hospitals to create departments like "Medical Oncology" and "Surgical Oncology" under the same ONCO specialty code
- Splitting into multiple plugins would cause data duplication and break MDT cross-discipline views

**How subspecialties are tagged:**
- `oncologySubspecialty` enum field on `OncologyCarePlan` tags which subspecialty owns each treatment leg
- `TumorBoardCase.attendees` JSON captures `{ staffId, role, specialty }` per attendee
- Phase 2 (Chemo) is naturally medical oncology; Phase 3 (Radiation) is naturally radiation oncology — they are sub-modules within the same plugin

**Supported subspecialties:** `medical_oncology`, `surgical_oncology`, `radiation_oncology`, `hemato_oncology`, `gynec_oncology`

---

## Permissions

All oncology permissions follow the pattern `oncology.<resource>.<action>`.

| Permission | Granted to |
|------------|-----------|
| `oncology.diagnosis.read` | Super Admin, Tenant Admin, Physician |
| `oncology.diagnosis.write` | Super Admin, Tenant Admin, Physician |
| `oncology.registry.read` | Super Admin, Tenant Admin, Physician |
| `oncology.staging.read` | Super Admin, Tenant Admin, Physician |
| `oncology.staging.write` | Super Admin, Tenant Admin, Physician |
| `oncology.tumor_board.read` | Super Admin, Tenant Admin, Physician |
| `oncology.tumor_board.manage` | Super Admin, Tenant Admin, Physician |
| `oncology.care_plan.read` | Super Admin, Tenant Admin, Physician |
| `oncology.care_plan.write` | Super Admin, Tenant Admin, Physician |
| `oncology.care_plan.approve` | Super Admin, Tenant Admin, Physician |
| `oncology.chemo_protocol.read` | Super Admin, Tenant Admin, Physician |
| `oncology.chemo_protocol.write` | Super Admin, Tenant Admin, Physician |
| `oncology.chemo_order.read` | Super Admin, Tenant Admin, Physician |
| `oncology.chemo_order.write` | Super Admin, Tenant Admin, Physician |
| `oncology.chemo_order.approve` | Super Admin, Tenant Admin, Physician (pharmacist sign-off) |
| `oncology.chemo_order.verify` | Super Admin, Tenant Admin, Physician, Nurse |
| `oncology.chemo_order.administer` | Super Admin, Tenant Admin, Nurse |

---

## Plugin Activation

### Feature Flag

The oncology plugin is gated by `feature.nav.oncology` in the `instance_configs` table (foundation DB). The `PluginGuard` checks this per request.

To enable (already done in seed; run this if starting from a fresh DB):
```sql
-- Run against zeal_foundation DB
INSERT INTO instance_configs (id, config_key, value, value_type, category, description, is_overridable, is_sensitive, created_at, updated_at)
VALUES (gen_random_uuid(), 'feature.nav.oncology', 'true', 'boolean', 'feature', 'Enable Oncology module navigation', true, false, NOW(), NOW())
ON CONFLICT (config_key) DO UPDATE SET value = 'true', updated_at = NOW();
```

### Seeding Permissions

Oncology permissions are defined in `seed/foundation/04-permissions.sql`. Role assignments are in `seed/foundation/05-role-permissions.sql` (super_admin gets all permissions via cross join).

If permissions are missing after a DB reset, re-run the seed files or use the runbook below.

### Troubleshooting Activation

If oncology API calls return **403 Forbidden**:
1. Check `feature.nav.oncology` in `instance_configs` — must be `true`
2. Log out and log back in — the JWT caches permissions at login time
3. Verify oncology permissions exist in `permissions` table and are granted to the user's role in `role_permissions`

See also: [Troubleshooting Plugin Activation](../../troubleshooting/README.md)

### Demo cohort

`seed/plugins/oncology/10-14-*.sql` hand-build five reference patients.
`seed/plugins/oncology/30-demo-cohort.sql` is an **opt-in** seed (not in
`run-seeds.sh`). It gives every other patient of the demo tenant a
deterministic cancer journey, usually the 900 `MRN-DEMO-*` patients from
`clinical/27-demo-activity.sql`, except 8 held back as registry candidates
(below). Run it after that file, on the same day.

- **Case mix**: 29 templates weighted toward the case mix of an Indian
  tertiary cancer centre, by sex and age band. Examples: oral cavity and
  laryngeal HNSCC, breast (HR+, HER2+ and triple negative), cervix,
  oesophagus, stomach, colorectal and rectum, gallbladder, liver, pancreas,
  NSCLC and SCLC, ovary, endometrium, thyroid, prostate, bladder, DLBCL,
  Hodgkin, myeloma, ALL, AML, CML, GBM and testis. Each template carries
  coded site, morphology, ICD-10, SNOMED, grade, biomarker profiles, a
  tumour marker and a stage-specific pathway (for example surgery then
  chemoradiation, neoadjuvant chemotherapy then surgery, definitive CRT,
  palliative chemotherapy, or a TKI for EGFR/ALK-positive lung).
- **Records per patient**: a diagnosis, clinical staging (plus pathological
  staging after surgery), a Wednesday tumour-board case, and a care plan with
  modalities and milestones. Systemic therapy gets a treatment plan with
  cycles and days. Doses are computed as in `treatment-schedule.ts`,
  including dose levels and delays. It also writes chemo orders,
  radiotherapy (prescription → simulation → plan → fractions → weekly reviews
  → completion summary), and timeline events. Surgery is booked in the OT
  module (request, schedule and signed report). Tumour markers are written as
  FINAL lab reports with the oncology lab catalogue's LOINC codes, so the
  registry's "Recent Oncology Labs" panel shows them, and mirrored into
  `clinical_observations`. The patient's existing encounters also get
  oncology chief complaints and ICD-10 diagnoses.
- **Stored formats** follow the app: TNM categories without the letter
  (`4a`, `2b`, `0`, because the UI adds T/N/M), and clock times in Asia/Kolkata.
  Radiotherapy and chemo schedules are only written once they would exist in
  practice: a radiotherapy prescription about 2 weeks before the first
  fraction, a schedule a few days before cycle 1. Later ones appear only as
  planned modalities in the care plan.
- **Relative to today**: patients registered in the last ~12 days are still
  in work-up (provisional diagnosis, tumour board scheduled). Today's day-care
  list is a mid-morning mix: some given, some infusing, the rest pending,
  approved or verified, and a few with labs out of range. The next few days
  are partly ordered, and some patients are mid-radiotherapy. Older patients are in
  surveillance, remission, palliative care or progression.
- **Extra protocols**: the seed adds five protocols if they are missing:
  `CisRT-Weekly`, `CROSS`, `Metronomic-HN` (oral metronomic methotrexate +
  celecoxib), `AML-7+3` and `Stupp-TMZ`.
- **Re-running** is safe. Ids derive from `onco-demo:<key>`, and a re-run
  first deletes the earlier run's rows and rows of patients that no longer
  exist. Patients with a hand-built diagnosis are not touched.
- **Registry candidates**: 8 `MRN-DEMO-*` patients are not registered, so the
  [candidate queue](#registry-candidate-queue--how-patients-enter-the-registry)
  has work. Each slot takes, by hash, a patient of the right sex and age with
  an outpatient visit 7–55 days ago, and gets one FINAL result ordered on that
  visit, with a real `clinical_orders` row. Pathology and PSA orders also carry their
  `lab_order_tests` row linked to the lab catalogue (Histopathology Examination, 33717-0, is a
  narrative test), so the lab result page opens the report. Histopathology is reported 2 days later,
  inside the 72-hour turnaround target:

  | Slot | Result | Expected in queue |
  |------|--------|-------------------|
  | 1 | Core biopsy, breast: invasive ductal carcinoma | high |
  | 2 | Punch biopsy, tongue: squamous cell carcinoma | high |
  | 3 | Colonoscopic biopsy: adenocarcinoma, sigmoid colon | high |
  | 4 | Diagnostic mammogram: BI-RADS 5 | medium |
  | 5 | Low-dose CT chest: Lung-RADS 4B | medium |
  | 6 | Coded encounter diagnosis C22.0 only | high |
  | 7 | PSA 14.2 ng/mL only | low |
  | 8 | Gastric biopsy: "negative for dysplasia and malignancy" | not listed |

  Every run removes these results, any registry entry added for these patients
  during a demo, and all their `registry_candidate_decisions`, so adds and
  dismissals are reset by the daily refresh. The demo VM's inpatient overlay
  (`infrastructure/demo-gcp/inpatient/02-clinical.sql`) only admits registered
  patients, so candidates are not on the oncology wards.


---

## Frontend Structure

```
frontend/src/plugins/oncology/
├── index.ts                          # Plugin registration, nav definition
├── types/index.ts                    # TypeScript interfaces (snake_case, matches raw SQL)
├── services/oncology-service.ts      # Axios API calls (BASE_URL = '/plugins/oncology')
├── hooks/use-oncology.ts             # React Query hooks
├── lib/dosing.ts, staging-rules.ts, fraction-schedule.ts # Copies of the backend files; must stay identical (mirrored-rules.test.ts)
├── lib/administration.ts             # Rows and states for drug preparation and administration
├── lib/datetime-local.ts             # Instants ↔ datetime-local inputs
├── lib/group-timeline.ts             # Groups chemo events by schedule and RT events by prescription; oldest- or newest-first
├── lib/timeline-journey.ts           # Pure layout for the timeline's journey chart, day-of-journey
└── components/
    ├── AddDiagnosisSheet.tsx         # Slide-over diagnosis form (legacy; the registry uses registry/new)
    ├── RegistryCandidateQueue.tsx    # Candidate queue, evidence list, dismiss dialog
    ├── TreatmentIntentBadge.tsx      # Colored badge component
    ├── protocol-builder/             # Phase builder, regimen matrix, schedule preview
    ├── treatment-schedule/DaySheet.tsx # Timed day sheet (checks, sequence, supportive care)
    ├── dashboard/PopulationHealthView.tsx # Population health tab (Recharts incidence + age/gender, stage bar)
    ├── cockpit/                      # Patient cockpit: DiseaseOverview, TreatmentJourney, MarkerTrends, NextUp
    ├── StagingFields.tsx             # System/edition/TNM/stage pickers with live checks (new + edit staging)
    ├── ModalityPlanEditor.tsx        # Care plan modalities, estimated end dates, overall dates
    ├── CarePlanStatusBar.tsx / StatusHistory.tsx # Approve, hold, resume, complete, cancel; who changed what and why
    ├── AdministrationTracker.tsx     # Per-drug start, pause, stop, complete and dose given
    ├── FractionScheduleFields.tsx / FractionDialogs.tsx # Treatment-day pattern and preview; deliver, miss, move
    ├── ReasonDialog.tsx              # Confirmation that needs a reason
    ├── AttendeeEditor.tsx            # Tumour-board attendees
    ├── StaffSelect.tsx               # Staff picker (tumour-board attendees)
    ├── TimelineJourney.tsx           # Cancer timeline swimlane overview (layout from lib/timeline-journey.ts)
    ├── TimelineEventCard.tsx / TimelineGroupCard.tsx # Timeline feed cards (a course groups its sessions)
    └── shared.tsx                    # LoadingState, EmptyState, StatusBadge, PatientCell

frontend/src/app/[locale]/(dashboard)/oncology/
├── dashboard/page.tsx                # Oncology Dashboard: Operations and Population health tabs
├── registry/
│   ├── page.tsx                      # Registered / Candidates tabs (?tab=candidates opens the queue)
│   ├── new/page.tsx                  # Registration form; ?patientId= pre-fills from the candidate queue
│   └── [patientId]/page.tsx          # Patient cancer cockpit (see below)
├── staging/
│   ├── page.tsx                      # Tumor staging list
│   ├── new/page.tsx
│   └── [id]/edit/page.tsx
├── tumor-board/
│   ├── page.tsx                      # Tumor board cases
│   ├── new/page.tsx
│   └── [id]/edit/page.tsx
├── care-plans/
│   ├── page.tsx                      # Care plans list
│   ├── new/page.tsx
│   └── [id]/edit/page.tsx
├── protocols/                        # Phase 2 — Chemo Protocols
│   ├── page.tsx                      # Protocol list with deactivate toggle
│   ├── new/page.tsx                  # Phase-based regimen builder, hydration, lab prerequisites
│   └── [id]/edit/page.tsx            # Same builder (plugins/oncology/components/protocol-builder/)
├── orders/                           # Phase 2 — Chemo Orders
│   ├── page.tsx                      # Order list with status filter
│   ├── new/page.tsx                  # BSA calculator, dose calculator, pre-chemo checklist
│   └── [id]/page.tsx                 # Order detail + approval/verify/administer workflow
├── treatment-plans/                  # Patient treatment schedules
│   ├── page.tsx                      # Schedule list (?carePlanId= redirects)
│   ├── new/page.tsx                  # Start schedule from a care plan
│   └── [id]/page.tsx                 # Cycle/day schedule, delay, dose level, day sheet, orders
├── day-care/page.tsx                 # Date worklist: board (plugins/oncology/components/day-care/), administration, pharmacy prep
└── timeline/[patientId]/page.tsx     # Cancer timeline: journey chart + newest-first feed
```

---

## Backend Structure

```
plugins/oncology/
├── athma-plugin.json                 # Plugin manifest: nav, permissions, extension points
└── backend/
    ├── prisma/schema.prisma          # Plugin-owned schema (plugin_oncology)
    ├── generated/                    # Prisma client for plugin_oncology schema
    └── src/
        ├── oncology.module.ts        # NestJS module, registers encounter types + charting panels
        ├── oncology.controller.ts    # REST endpoints via @PluginController('oncology')
        ├── oncology.service.ts       # Raw SQL via $queryRawUnsafe() (no cross-schema Prisma joins)
        ├── protocol-phases.ts        # Phase regimen parse/derive/resolve
        ├── registry-candidates.ts    # Candidate-queue rules: malignancy/RADS text matching, ICD ranges, grouping
        ├── dosing.ts                 # Dose units and patient-dose calculation (mirrored in the frontend)
        ├── staging-rules.ts          # Staging codes and contradictions (mirrored in the frontend)
        ├── fraction-schedule.ts      # Fraction dates, pattern and dose checks (mirrored in the frontend)
        ├── status-rules.ts           # Care plan, tumour board and schedule transitions, reasons
        ├── administration-rules.ts   # What verification and completion need on record
        ├── sql-update.ts             # Builds UPDATEs from the fields sent; blank clears a field
        ├── treatment-schedule.ts     # Pure schedule generation, order items, dose adjustments
        ├── treatment-schedule.service.ts    # Treatment plans, cycles, days, worklist
        └── treatment-schedule.controller.ts # /treatment-plans, /treatment-days
```

---

## Developer Notes

### Raw SQL and UUID Casting

All database queries in `oncology.service.ts` use `$queryRawUnsafe()` because the plugin schema (`plugin_oncology`) has no Prisma relations to the core clinical schema. This has a critical consequence:

**`$queryRawUnsafe` sends JavaScript string values as PostgreSQL `text` OID (25).** PostgreSQL does not have an implicit `uuid = text` operator, so every UUID parameter in every clause requires an explicit `::uuid` cast:

```sql
-- WHERE — without ::uuid cast produces ERROR 42883
WHERE tenant_id = $1::uuid AND patient_id = $2::uuid

-- INSERT VALUES — without ::uuid cast produces ERROR 42804
VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, ...)

-- Validation subqueries
WHERE id = $1::uuid AND tenant_id = $2::uuid
```

This must be applied to **all** UUID parameters — filter positions, insert positions, and update conditions. One missing cast produces a 500 error with a PostgreSQL error code (42883 or 42804) in the service logs.

**Alternative approach:** `$queryRaw` with tagged template literals sends parameters as OID 0 (unknown), which PostgreSQL coerces from column context — no explicit casts needed. However, `$queryRawUnsafe` is currently used throughout the plugin for dynamic filter construction.

### TypeScript: `exactOptionalPropertyTypes`

The clinical service `tsconfig.build.json` sets `exactOptionalPropertyTypes: true`. This means service method filter parameters typed as `{ prop?: string }` are **not** compatible with `string | undefined` returned by `@Query()`. Filter types must use explicit `| undefined`:

```typescript
// Correct — compatible with @Query() return type
filters: { patientId?: string | undefined; clinicalStatus?: string | undefined }

// Wrong — TS2379 error under exactOptionalPropertyTypes
filters: { patientId?: string; clinicalStatus?: string }
```

TypeScript errors in plugin code cause the `PluginLoaderModule`'s `require()` to throw, which is silently caught — the plugin is skipped and all plugin routes return 404. Always run `npm run type-check` before starting the service.

### Request Context

The oncology service resolves tenant and user context from `RequestContext` (imported from `@zeal/shared-utils`). This is a separate `AsyncLocalStorage` singleton from the clinical service's `RequestContextService`. Both are populated by the `RequestContextModule` middleware registered in `app.module.ts`. The `tsconfig-paths` configuration ensures the plugin resolves to the same module instance as the clinical service — do not import `RequestContext` from a different path.

---

## Phase 2 Chemo Workflow (ASCO/ONS Safety Standards)

The Phase 2 chemotherapy module implements ASCO/ONS Chemotherapy Administration Safety Standards:

| ASCO/ONS Standard | Implementation |
|---|---|
| Standardised protocol naming | `ChemoProtocol.code` unique per tenant |
| Complete regimen specification | `phases` JSON: per-phase cycles and drugs (dose, route, days, formula, infusion), cycle-specific overrides, dose levels |
| Dose calculation (BSA/weight/AUC) | Calculated by the server and stored in `chemo_orders.items`; an order with an uncalculated dose cannot be submitted or approved |
| Organ function dose adjustment | `hepatic_adjustment_grade`, `renal_adjustment_grade`; manual adjustment rows |
| Lab prerequisites before cycle | `lab_prerequisites` on protocol; checklist review on order |
| Informed consent documented | Pre-chemo checklist checkbox + consent date in `pre_chemo_checklist` JSON; **required before approval** |
| Allergy check | Manual review captured in `pre_chemo_checklist`; **required before approval** (not yet linked to the patient allergy list) |
| Pharmacist/second-physician sign-off | `approveChemoOrder` → `approved_by`, `approved_at`; approver must differ from the ordering provider |
| Nurse bedside verification (dual-check) | `verifyChemoOrder` → `verified_by` (must differ from approver), `second_verified_by` (independent user; required under dual sign-off) |
| Administration time documentation | `administration_details` JSON per drug: start, pauses, stop or completion, and dose given |
| Adverse event capture (CTCAE) | `adverse_reactions` JSON with CTCAE grade 1–5 |
| Dual sign-off switch | `oncology.chemo.require_dual_sign` config key (declared in `athma-plugin.json`, default `true`) |

**Order status workflow:**
```
draft → pending → approved → verified → in_progress → completed
pending | approved | verified | in_progress → held → (resume) pending
draft | pending | approved | verified | held → cancelled
```

**Server-side enforcement.** The rules live in `backend/src/chemo-order-rules.ts` (pure functions, unit-tested
with `npm test` in `plugins/oncology`) and are applied by `OncologyService` before every write. Each
`UPDATE` also re-checks the expected status in its `WHERE` clause so concurrent transitions cannot both win.

- New orders can only be created as `pending` (default) or `draft`; `ordering_provider` is always the
  signed-in user. The protocol must be active.
- Approval requires a different user from the ordering provider and a complete pre-chemo checklist:
  `consentDocumented`, `allergiesReviewed`, `labsReviewed`, `labsWithinRange`, `bsaVerified`, `doseVerified`
  (`premedicationsOrdered` is optional). Orders created from a treatment day start with an empty
  checklist, which is completed on the order screen before approval.
- Changing an order's measurements, cycle, day or adjustments clears the BSA and dose ticks of its
  checklist, so they are checked again before approval.
- Verification needs, for every drug: prepared by, preparation time, lot number and an expiry date that has
  not passed. All nine bedside checks must be ticked.
- A day can be completed only when every drug was given (start, end and dose given) or stopped with a
  reason. Each adverse reaction needs its drug, CTCAE grade and type.
- Hold, cancel and resume need a reason.
- Verification cannot be done by the approver. `second_verified_by` must be a user id different from the
  verifier; under dual sign-off it is required and must also differ from the approver and orderer.
- With dual sign-off on, administration starts only from `verified` with a second verifier recorded; with
  it off, `approved` orders may also start.
- `held` orders are resumed to `pending` with all sign-offs cleared, so they are approved and verified again.
- Completed and cancelled orders cannot be held or cancelled; an `in_progress` order must be held before
  it can be cancelled.

**Dual sign-off resolution.** `OncologySettingsService` reads `oncology.chemo.require_dual_sign` from
foundation's public `GET /api/v1/configs/resolve` (tenant-level, cached 60 s per tenant) using `fetch`,
because the plugin cannot resolve `@zeal/config-client` at runtime. Any failure, missing key or
non-`false` value means dual sign-off is required (fail closed).

Care plan approval (`approved_by`) and radiation prescription approval (`approved_by` / `approved_at`,
leaving `prescribed_by` intact) are likewise attributed to the signed-in user only.

**Schema impact.** `radiation_prescriptions` gained nullable `approved_by` and `approved_at` columns.
Existing databases need a schema push (additive, no data loss; the push is scoped to the
`plugin_oncology` schema) before approving radiation prescriptions. `db:push` needs
`CLINICAL_DATABASE_URL`, which is not set in the plugin directory; locally, take it from the clinical
service's env file:

```bash
cd plugins/oncology
CLINICAL_DATABASE_URL="$(grep -E '^CLINICAL_DATABASE_URL=' ../../backend/services/clinical/.env.local | cut -d= -f2-)" npm run db:push
```

**January 2027 schema and data change.** `db:push` (as above) adds `stage_override_reason`,
`chemo_orders.items` and `treatment_plan_id`, day status reasons, `status_history` on tumour board cases and
care plans, `schedule_pattern`, `dose_variance_reason` and `early_completion_reason`, and makes
`radiation_prescriptions.encounter_id` optional. All additive. Then run the data fix once; it can be
repeated safely:

```bash
cd plugins/oncology/backend/prisma/data-fixes
psql "$CLINICAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f 2027-01-oncology-gap-fixes.sql
```

It converts staging codes, clears patient ids that were stored as radiation encounter ids, links existing
orders to their schedule, and lists what needs a person: protocol lines whose unit and formula disagree, oral
drugs with no doses per day, stagings that break the rules, and courses above their prescribed dose.

## Radiation Therapy

```
DRAFT → APPROVED → ACTIVE → COMPLETED
DRAFT | APPROVED | ACTIVE → CANCELLED (with a reason)
```

- **Prescription:** total dose, dose per fraction and number of fractions must agree. The treatment site is
  required, and laterality too for paired sites. The prescriber cannot approve their own prescription.
  Only a draft can be edited. Rx numbers are generated (`RTX-YY-NNNNN`).
- **Activation** needs a completed simulation, an approved plan, and all fractions scheduled on it. A plan is
  approved only after contouring and physics QA are done.
- **Fractions** take their count and dose from the prescription. Dates follow `schedule_pattern`: Monday to
  Friday, twice daily with a minimum gap, alternate days, every N days or selected weekdays, skipping the
  listed holidays. The holiday list is typed per prescription; it is not linked to a facility calendar.
- **Deliver** needs an active prescription. A dose other than planned needs a reason, and the course can never
  exceed the prescribed total. **Miss** needs a reason and by default adds a make-up fraction after the last.
  A fraction can be **moved**, one at a time.
- **Completion** adds up delivered fractions and dose on the server; stopping short needs a reason.

## Phase Roadmap

| Phase | Scope | Status |
|-------|-------|--------|
| Phase 1 | Registry, Diagnosis, Staging, Tumor Board, Care Plan | Complete |
| Phase 2 | Chemotherapy — ChemoProtocol → consent → lab check → ChemoOrder → administration | Complete |
| Phase 3 | Radiation Therapy — prescription, simulation, planning, fractions, on-treatment review, completion | Implemented ([API](../../api/ONCOLOGY-API-ENDPOINTS.md#radiation-therapy)) |
