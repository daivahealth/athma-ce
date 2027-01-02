---
title: 'Oncology'
group: 'Clinical care'
order: 60
routes: ['/oncology/dashboard', '/oncology/registry', '/oncology/staging', '/oncology/tumor-board', '/oncology/care-plans', '/oncology/protocols', '/oncology/orders', '/oncology/treatment-plans', '/oncology/day-care', '/oncology/radiation', '/oncology/catalogs', '/oncology/timeline']
description: 'The Oncology Dashboard and the cancer pathway from the Oncology Registry through staging, tumour board and care plans to chemo protocols, chemo orders, treatment schedules, the day-care worklist, radiation therapy, catalogs and the cancer timeline.'
---

Shown when your organisation has Oncology switched on.

The **Oncology** section of the sidebar follows a patient's cancer care in the order it happens. Each
step leans on the one before it:

1. **Oncology Registry**: record the cancer diagnosis. Everything else hangs off this record.
2. **Tumor Staging**: record a TNM (or other) staging against the diagnosis.
3. **Tumor Board**: schedule the case for the multidisciplinary team (MDT) and record its decision.
4. **Care Plans**: write the treatment plan, one row per modality (surgery, chemotherapy, radiation…),
   each with its own schedule and, for chemotherapy, its protocol.
5. **Chemo Protocols**: the hospital's library of regimens the care plan picks from.
6. **Treatment Schedules**: turn the care plan's chemotherapy into a dated, cycle-by-cycle schedule.
7. **Chemo Orders**: one order per treatment day, taken through approval, verification and
   administration.
8. **Day-care Worklist**: everyone due on a date, with administration sheets and a pharmacy prep list.
9. **Radiation Therapy**: prescriptions, simulation, planning, fractions and reviews.
10. **Catalogs**: the reference lists (cancer types, sites, histologies) the forms pick from.
11. **Cancer Timeline**: one patient's whole journey on a single line.

**Oncology Dashboard**, at the top of the section, is the service at a glance. See
[Oncology Dashboard](#oncology-dashboard).

A patient can have more than one diagnosis (a second primary, or a recurrence tracked separately).
Staging, tumour board cases, care plans and orders always belong to one diagnosis.

The oncology lists (registry, staging, tumour board, care plans, protocols, orders, treatment schedules,
radiation and the timeline's patient list) show 20 rows at a time. The footer under each table says which
rows you are looking at out of the total, such as "Showing 21–40 of 132", with **Previous** and **Next**
to move between pages. Search and the filters look through every record, not just the page on screen,
and changing either goes back to the first page.

### Picking the patient and the diagnosis

The **Add** and **Create** forms on these screens start the same way:

1. Under **Select Patient**, search for the patient. Once chosen, they show in a **Patient** card with
   their MRN, age, gender and phone. **Change** picks someone else.
2. If the patient has exactly one active diagnosis it is chosen for you and shows in a **Cancer
   Diagnosis** card (cancer type, site, laterality, diagnosis date, spread, status, grade, histology). If
   they have more than one, pick it under **Select Cancer Diagnosis**; **Change** on the card lets you
   pick again.
3. The rest of the form appears only once a diagnosis is chosen.

**If instead:** the card says "No active cancer diagnoses found." Only diagnoses with clinical status
**Active** are offered. Press **Add one first** to register the diagnosis, or edit the existing one back
to Active.

The staging, tumour board and care plan edit forms show the same two cards side by side, read-only,
above the fields; **Edit Diagnosis** shows only the **Patient** card.

The save button stays greyed out until every field marked with `*` is filled. These screens do not show a
message when the server refuses a save: the form simply stays open. If that happens, check your entries
and try again, and report it if it persists.

To leave a form without saving, press **Cancel** at the bottom or the list's name in the breadcrumb at
the top (for example **Tumor Staging** › New).

### Status colours

Statuses on the care plan, tumour board, chemo order, treatment schedule and treatment day screens share
one set of colours, shown as a badge with a dot:

| Status | Colour | Meaning |
| --- | --- | --- |
| **draft** | Slate | Not yet in use |
| **planned** | Sky | A treatment day still to come |
| **pending** | Amber | A chemo order waiting for approval |
| **in review** | Purple | A tumour board case being discussed |
| **revised** | Cyan | A care plan replaced by a newer version |
| **scheduled**, **ordered** | Blue | Booked; a treatment day with an order |
| **approved** | Indigo | Order signed off by pharmacist or physician |
| **verified** | Teal | Order checked by the nurse at the bedside |
| **active** | Green | In force |
| **in progress** | Violet | Infusion under way |
| **given**, **completed** | Emerald | Done |
| **held**, **on hold** | Orange | Paused |
| **deferred** | Amber | Tumour board case put off |
| **skipped** | Slate | Deliberately left out |
| **cancelled** | Rose | Will not happen |

Treatment intents have their own colours: **curative** green, **adjuvant** blue, **neoadjuvant** indigo,
**palliative** purple, **surveillance** amber, **supportive** teal. So do modalities on a care plan:
surgery rose, chemotherapy violet, radiation amber, immunotherapy teal, hormonal fuchsia, targeted indigo,
palliative purple, surveillance sky.

A chemo protocol's phases are coloured by their position, in this order: sky, violet, emerald, orange,
fuchsia. The same colour marks the phase in the protocol builder, on the treatment schedule's cycle
cards and on the day-care worklist.

## Oncology Dashboard

The dashboard has two tabs: **Population health** (who has cancer and how they are doing), which
opens first, and **Operations** (the day's work).

### Population health

Choose a period (**All time**, **Last 12 months**, **Last 3 years** or **Last 5 years**). Every figure
counts the diagnoses dated in that period.

- **Tiles**: patients and diagnoses, median age at diagnosis, the share diagnosed at stage III–IV, the
  median days from diagnosis to first treatment, the share treated within 30 days, and the share of care
  plans with curative intent (with remission and recurrence rates). Late stage turns amber at 30% and
  orange at 50%; time to treatment turns amber above 30 days, and treated-within-30-days below 70%.
- **New diagnoses by month**: the last 12 months. Point at a bar for the exact count.
- **Age at diagnosis by gender**: diagnoses in each age band, female and male side by side.
- **Stage at diagnosis**: the first staging recorded for each diagnosis, from stage 0 (lightest) to
  stage IV (darkest), plus unstaged.
- **By cancer type**: the ten commonest cancers with median age, late-stage share, days to treatment and
  remission share.
- **Screenable cancers**: breast, cervical, oral and colorectal cancers, which have screening
  programmes. A high late-stage share here points to missed early detection.
- **Where patients live**: patients by city, from the address on their registration.
- **Outcomes and intent**: current clinical status and treatment intent across the cohort.

First treatment is the earliest chemo order, treatment schedule start or radiation start for the
diagnosis. Survival is not shown, because the patient record does not hold a date of death.

### Operations

The Operations tab shows one day, today by default. Use the arrows or the date box to look at another day,
and **Today** to come back. It refreshes itself every minute; **Refresh** updates it now. The line under
the heading says how many items are waiting for sign-off.

Each tile is coloured by what it asks of you: amber or orange when something is waiting, red when
something was missed or is overdue, green when all is clear, grey when there is nothing to show. Click a
tile to open the screen where that work is done.

- **Treatment today**: patients on the day-care worklist and how many have no chemo order yet, chemo
  running now, radiation fractions planned and missed, and active chemo and radiation courses.
- **Waiting for action**: chemo orders to approve, to verify and on hold, radiation prescriptions and
  care plans to approve, and tumour board cases whose meeting date has passed without a decision.
  The chemo tiles open **Chemo Orders** already filtered to that status.
- **Caseload and pathway gaps**: patients with active disease (active, recurrence or relapsed), new
  diagnoses in the last 30 days, metastatic patients, and active diagnoses that have no staging, no open
  care plan, or have never been to a tumour board.

Below the tiles, **Upcoming tumour board** lists the open cases (overdue ones in red),
**Chemo orders needing action** lists orders waiting for approval, verification or on hold, and
**Active disease by cancer type** shows the caseload split by cancer type.

## Oncology Registry

**Oncology Registry** (`/oncology/registry`) has two tabs: **Registered** lists every registered cancer
diagnosis, one row per diagnosis; **Candidates** lists patients the system thinks should be added.

- **Patient**: name, MRN, gender and age.
- **Cancer Type** and **Primary Site**.
- **Stage**: the latest stage group, such as **Stage IIIA**, or **Not staged**.
- **Metastatic**: **localized** green, **regional** yellow, **distant** red, **unknown** grey.
- **Clinical Status**: active, remission, recurrence, relapsed or resolved.
- **Diagnosis Date**.
- **Care Plan**: the status of the diagnosis's care plan, or **None**.
- A pencil at the end of the row opens the diagnosis for editing.

Search by patient name or MRN, and filter by clinical status. The footer under the table shows the total number of registry entries and pages through them 20 at a time.

### Review registry candidates

**Go to:** **Oncology Registry** → **Candidates**. When anyone is waiting, an amber banner on the
**Registered** tab and a count on the tab say so.

A patient appears here when they are not in the registry yet and a result from the last 6 months
suggests cancer:

- **Confirmed** (red): a finalised biopsy or pathology report that reports a malignancy, or a coded
  cancer diagnosis (ICD-10 C00–C97, or D00–D09 in situ).
- **Suspected** (amber): an imaging report suspicious for malignancy, such as BI-RADS 4 or 5,
  PI-RADS 4 or 5, LI-RADS 5 or Lung-RADS 4.
- **Indicative** (grey): a tumour marker above normal, with nothing else.

Each candidate shows the results that flagged them: the type, test, date and the sentence that
matched. Statements such as "negative for malignancy" are not counted. Select a test name to open
the full report (coded diagnoses have no report).

1. Read the results.
2. Press **Add to Registry** to register the patient (see below), or **Dismiss** to remove them from
   the queue. Dismissing needs a reason; pick one or type your own.

**Check:** the patient is gone from **Candidates**. A dismissed patient comes back only if a new result
suggests cancer.

### Add a diagnosis

**Go to:** **Candidates** → **Add to Registry** on the patient. For a patient with no result in the
system, such as one referred with an outside biopsy, use **Add Manually**
(`/oncology/registry/new`).

From the queue, the patient is already picked, **Source Results** shows the results, and the
**Diagnosis Date** is set to the date of the confirming result. A coded diagnosis fills the
**ICD-10 Code**. If there is only imaging or a tumour marker, **Verification Status** starts as
**Provisional**. Check and change these as needed.

1. Pick the patient (manual entry only).
2. Under **Cancer Identity**, choose the **Cancer Type** (type to search). The **Primary Site** list then
   shows only the sites mapped to that cancer type, marked "(filtered for selected cancer type)", with the
   usual site marked **(default)**. If the cancer type has no mapped sites, every site is offered.
3. Choosing a site fills **Site Code (ICD-O-3)**; choosing a **Histology / Morphology** fills
   **Morphology Code (ICD-O-3)**. You can overwrite either code.
4. Optionally set **Laterality** and **ICD-10 Code**.
5. Under **Clinical Assessment**, enter the **Diagnosis Date** and, if known, **Grade** (G1 to G4, GX),
   **Metastatic Status**, **ECOG Performance Status**, **Clinical Status** (default Active),
   **Verification Status** (default Confirmed), **This is a recurrence** and **Notes**.
6. Press **Add to Registry**.

**Check:** you are back on the registry and the patient is listed.

The cancer types, sites and histologies come from [Catalogs](#catalogs). If what you need is missing,
ask whoever maintains the catalogs to add it.

### Edit a diagnosis

The pencil opens **Edit Diagnosis** (`/oncology/registry/diagnosis/{id}/edit`), headed with the patient.
The fields are the same, except that the patient cannot be changed and the cancer type is a plain
drop-down. **Cancer Type**, **Primary Site** and **Diagnosis Date** must stay filled. Set the clinical
status here when a patient goes into remission or relapses.

### Patient Cancer Profile

**Patient Cancer Profile** (`/oncology/registry/{patientId}`) is the whole oncology history of one
patient on one page, read-only. It is the place to get up to speed on a patient before a clinic, a tumour
board or a day-care visit. Nothing on it can be edited; each section says where its records are changed.

**Go to:** the back arrow on the patient's [Cancer Timeline](#cancer-timeline), or a **Diagnosis** event
on it. The registry rows do not link here: their pencil opens the diagnosis for editing.

The page is headed "Complete oncology history for this patient". It does not repeat the patient's name;
check it from the timeline or the registry before you act on what you read. The sections run top to
bottom in this order, and each says so plainly when it has nothing to show.

#### Cancer Diagnoses

A card for every diagnosis registered for the patient, active or not:

- the **cancer type** as the card title, with the **clinical status** badge (active, remission,
  recurrence, relapsed or resolved) on the right;
- the **primary site** underneath;
- grey tags for **Grade**, **laterality** and **spread** (localized, regional, distant or unknown), and a
  red **Recurrence** tag when the diagnosis was entered as a recurrence;
- **Diagnosed:** the diagnosis date, and the **ECOG** score at diagnosis when one was recorded.

To change any of it, use the pencil on the diagnosis's row in the [Oncology Registry](#oncology-registry)
([Edit a diagnosis](#edit-a-diagnosis)).

**If instead:** the page says "Patient not found in oncology registry", the link points at someone with
no oncology record. Register the diagnosis first ([Add a diagnosis](#add-a-diagnosis)).

#### Recent Oncology Labs

The latest **final** or **amended** result of each lab test that the lab catalogue files under the
**Oncology** category (tumour markers, for example), one row per test:

| Column | What it shows |
| --- | --- |
| **Test** | The test name. |
| **Result** | The value with its unit. |
| **Reference Range** | Low to high, or the range text when the test has no numbers. |
| **Flag** | **Critical** red, **Abnormal** amber, otherwise **Normal** green. |
| **Date** | When the result was reported. |

Earlier results of the same test, and preliminary results, are not listed; open the patient's
**Results** for the full history. A test only appears here once its catalogue entry is in the Oncology
category, so ask whoever maintains the lab catalogue if a marker you expect is missing.

#### Surgical History (OT)

Every operating theatre request for the patient, not only cancer surgery: **Procedure**, **Priority**,
**Status**, **Preferred Date** and **Report**, the status of the latest operation report, or `-` when
none has been written. Requests and reports are worked in the Operating Theatre screens.

#### Staging History

Every staging recorded against any of the patient's diagnoses: **System** (with edition), **Type**
(clinical, pathological, restaging or recurrence), **Stage** group, **TNM** (`T2 N1 M0`, with `?` for a
category not recorded) and **Date**. Superseded and entered-in-error records are listed too; their status
is on [Tumor Staging](#tumor-staging), where they are changed.

#### Tumor Board Decisions

The patient's MDT cases: **Meeting Date**, **Treatment Intent**, the **MDT Recommendation** (cut short
to one line), the review **Outcome** and the case **Status**. Open the case from
[Tumor Board](#tumor-board) to read the whole recommendation or record a decision.

#### Care Plans

A card per care plan with its **plan number**, **Version**, status, treatment intent and oncology
subspecialty, and the **Approved** date when the plan has one. Plans are opened and edited from
[Care Plans](#care-plans); the treatment days themselves are on the plan's
[treatment schedule](#treatment-schedules).

#### View Timeline

**View Timeline**, top right, opens the same patient's [Cancer Timeline](#a-patients-timeline): the
same history as dated events, with manual notes and a printable summary.

## Tumor Staging

**Tumor Staging** (`/oncology/staging`) lists staging assessments across all patients: **Patient**,
**Cancer Type** (with site), **System** (with edition), **Type**, **Stage**, **TNM**, **Grade**,
**Date** and **Status**.

- **Type** is coloured: **Clinical** blue, **Pathological** purple, **Restaging** yellow, **Recurrence**
  orange.
- **Status** is **active** green, **superseded** grey or **entered in error** red.
- TNM shows as `T2 N1 M0`, with `?` for a category not recorded.

Search by patient, MRN, cancer type, site, stage or system, and filter by staging type.

### Add a staging

**Go to:** **Add Staging** (`/oncology/staging/new`).

1. Pick the patient and the diagnosis.
2. Under **Staging**, choose the **System**. Only systems used for the patient's cancer are offered: AJCC or
   UICC TNM for most solid tumours, FIGO for gynaecological cancers, Lugano or Ann Arbor for lymphoma, Rai
   or Binet for CLL, R-ISS for myeloma, and so on. Then choose the **Edition** (required for TNM and FIGO),
   the **Staging Type** (default Clinical), the **T**, **N** and **M Category** (required for TNM; choose
   TX, NX or MX when one cannot be assessed) and the **Stage**.
3. Under **Date & Status**, enter the **Staging Date**. **Status** defaults to Active. Add **Notes** if
   needed.
4. Press **Add Staging**.

**System** and **Staging Date** are always required. The stage is not worked out for you: choose it from your
staging manual.

**If instead:** an amber box says the stage does not fit, for example "T2 N1 M1 has distant metastasis, which
is stage IV, not II". Correct the category or the stage. If the record really must say this, such as a stage
copied from another hospital's report, fill in **Reason for recording this stage**.

When a patient is restaged, add a new record with type **Restaging** and set the old one to
**Superseded** ([Edit a staging](#edit-a-staging)).

### Edit a staging

The pencil on a staging row opens **Edit Tumor Staging** (`/oncology/staging/{id}/edit`), headed with
the cancer type and site.

1. Check the two banners: the patient (blue: name, MRN, age, gender, phone) and the cancer diagnosis
   (rose: cancer type, site and code, laterality and the rest). Neither can be changed here; a staging
   made against the wrong patient or diagnosis is marked **Entered in Error** and added again.
2. Change the **System**, **Edition**, **Staging Type**, **T**, **N**, **M** or **Stage** as needed. The
   same checks apply as when adding one.
3. Under **Date & Status**, correct the **Staging Date** or change the **Status**:
   - **Active**: the staging in use.
   - **Superseded**: replaced by a later staging, usually a **Restaging**. It stays in the history.
   - **Entered in Error**: should never have been recorded. It stays visible, in red.
4. Press **Save Changes**, or **Cancel** to leave without saving.

**Check:** you are back on the staging list with the new values and status.

**System** and **Staging Date** must stay filled; **Save Changes** is greyed out until they are.

The latest staging also shows on the patient's encounter, in the **Oncology Staging** panel of the chart.

## Tumor Board

**Tumor Board** (`/oncology/tumor-board`) lists MDT cases: **Patient**, **Cancer Type**, **Meeting
Date**, **Attendees** (the first two roles, then "+n more"), **Treatment Intent**, **MDT
Recommendation** (**Pending** until written), **Outcome** and **Status**.

**Outcome** is coloured: **Approved** green, **More Info Needed** yellow, **Second Opinion** orange,
**Clinical Trial** blue. Filter by status (Scheduled, In Review, Completed, Deferred) and search by
patient, cancer type, recommendation or intent.

### Schedule a case

**Go to:** **Schedule Case** (`/oncology/tumor-board/new`).

1. Pick the patient and the diagnosis.
2. Under **Meeting Details**, enter the **Meeting Date**. **Status** starts as Scheduled.
3. Under **Attendees**, choose the person, role and specialty for each row; **Add** gives another row. Empty
   rows are dropped.
4. Under **Clinical Information**, fill in what will be presented: **Clinical Summary**, **Imaging
   Findings**, **Pathology Report** and **Molecular / Genomic Profile**.
5. Leave **MDT Decision** empty for now, or fill it in if the board has already met.
6. Press **Schedule Case**.

### Record the decision

After the meeting, open the case with its pencil (**Edit Tumor Board Case**,
`/oncology/tumor-board/{id}/edit`):

1. Set **Status** to **Completed** (or **Deferred**).
2. Under **MDT Decision**, choose the **Treatment Intent** and **Review Outcome** (Approved, Deferred —
   Needs more info, Second opinion required, Clinical trial referral) and write the **MDT
   Recommendation**.
3. Press **Save Changes**.

A case can be completed only with the intent, outcome and recommendation filled: "Record the outcome,
recommendation to complete the case." A completed case is locked. To change it, press **Reopen Case** and
give a reason; it returns to **In Review**, and the change is listed in the case's history.

The decision does not create a care plan by itself. Write the care plan next.

## Care Plans

**Oncology Care Plans** (`/oncology/care-plans`) lists treatment plans: **Plan #** (numbered
`OCP-YYYYMM-NNNNN`), **Cancer Type**, **Treatment Intent**, **Subspecialty**, **Modalities** (the first
three as coloured tags, with the chemo protocol code in brackets), **Cycles** (such as `6 × 21d`, taken
from the chemotherapy modality), **Status** and **Version**.

Filter by status and intent; search by plan number, cancer type, site or notes. Each row has a pencil to
edit, and a plan with chemotherapy also has a calendar button, **Treatment schedule**, which opens the
plan's running schedule or starts one (see [Treatment Schedules](#treatment-schedules)).

### Create a care plan

**Go to:** **Create Care Plan** (`/oncology/care-plans/new`).

1. Pick the patient and the diagnosis.
2. Under **Treatment Plan**, choose the **Treatment Intent** (required) and optionally the **Oncology
   Subspecialty**.
3. Under **Planned Modalities**, set one row per modality, in the order they will happen. **Add** gives
   another row and the bin removes one. For each row:
   - choose the modality and its status (**Planned**, **In Progress**, **Completed**, **Cancelled**);
   - for **Chemotherapy**, choose the **Chemo Protocol**. Only protocols for the diagnosis's cancer type
     are offered. Choosing one fills **Planned Cycles** and **Cycle Duration (days)** from the protocol,
     and shows its cycles and emetogenic risk; you can still change the numbers. "No protocols found for
     …" means the library has none for that cancer type yet;
   - for **Immunotherapy**, **Hormonal Therapy** and **Targeted Therapy**, enter **Planned Cycles** and
     **Cycle Duration (days)**;
   - for **Radiation**, enter **Planned Fractions**;
   - for any modality, a **Start Date**, **End Date** and **Details (optional)**.
4. Check the **End Date** of each modality: it is estimated from the start date and the cycles or fractions
   until you set it yourself. **Overall Schedule** follows the modality dates.
5. Add any **Notes**.
6. Press **Create Care Plan**. The plan is saved as a **Draft**.

**Check:** the plan is listed with its modalities and, for chemotherapy, the protocol code.

### Approve, hold, complete or cancel a care plan

Open the plan with its pencil. The bar at the top has the buttons its status allows:

- **Approve Saved Plan** on a draft makes it **Active**. This is the only way a plan becomes active. It needs
  at least one modality and the care plan approval permission. Save your changes first.
- **Hold**, **Resume**, **Complete** and **Cancel Plan** on an active or held plan. **Hold** and **Cancel
  Plan** ask for a reason.

Each change is listed with who made it, when and why. Only active care plans can start a treatment schedule,
and new chemo orders link to an active plan with a chemo protocol first.

### Edit a care plan

The pencil opens **Edit Care Plan** (`/oncology/care-plans/{id}/edit`), headed with the plan number and
patient. Change the intent, subspecialty, modalities, dates or notes, then **Save Changes**. A completed,
cancelled or revised plan can no longer be changed, except for its notes.
Changing the protocol here does not change a treatment schedule already started from the plan.

## Chemo Protocols

**Chemo Protocols** (`/oncology/protocols`) is the hospital's regimen library: **Code**, **Protocol
Name**, **Cancer Type**, **Intent**, **Cycles**, **Emetogenic Risk**, **Drugs** (how many different
drugs) and **Status**.

- **Cycles** shows each phase for a phased protocol, such as `AC 4×14d → Paclitaxel 4×14d`, or simply
  `6 × 21d`.
- **Emetogenic Risk**: **minimal** green, **low** blue, **moderate** amber, **high** red.
- **Status** is **Active** or **Inactive**.

Search by code, name or cancer type, and type a cancer type into **Filter by cancer type**. Inactive
protocols are hidden unless you tick **Show inactive**.

The power button on an active row deactivates the protocol at once, without asking. It is then no longer
offered on new care plans and orders; existing orders and schedules keep it. There is no button to
reactivate it.

### Create a protocol

**Go to:** **Create Protocol** (`/oncology/protocols/new`).

1. Under **Protocol Identity**, enter the **Protocol Code** (unique in your hospital, turned into capitals,
   such as `AC-T`), the **Protocol Name**, the **Cancer Type** (from the catalog), the **Treatment Intent**
   and optionally the **Emetogenic Risk** and a **Description**.
2. Build the regimen under **Regimen & Cycles** (below).
3. Add **Pre-medications**, a **Hydration Protocol** (fluid, rate in mL/hr, duration in hours, and **Pre**,
   **Concurrent** or **Post**), **Lab Prerequisites** (test, parameter, minimum value, unit, and how
   recent: within 24h, 48h, 7 days or 14 days) and **Supportive Care**.
4. Press **Create Protocol**.

**Protocol Code**, **Protocol Name**, **Cancer Type** and **Treatment Intent** are required.

### Phases

A protocol is split into **phases** when the drugs change partway through, for example AC × 4 then
Paclitaxel × 4. Each phase is a card with its own **Phase name**, **Cycles** and **Cycle length
(days)**, and a badge showing which cycles it covers, such as **C5–C8**: cycles are numbered straight
through all the phases. The heading totals the cycles and days.

- **Add Phase** adds a phase after the last, with the same cycle length.
- The arrows move a phase up or down, the copy button duplicates it (named "(copy)"), and the bin removes
  it.

Each phase has one line per drug: **Drug**, **Dose**, **Unit** (mg/m², mg/kg, mg, units/m², AUC),
**Route** (IV, PO, SC, IM, IT), **Days** in the cycle (such as `1, 8` or `1-14`), **Calculated** and
**Infusion (min)**. **Calculated** is not a choice: the unit decides whether the dose goes by BSA, weight, AUC
or is fixed. **Add drug to …** adds a line.

The arrow at the end of a drug line opens its extras, with a count when any are set:

- **Doses per day**, for a drug taken more than once a day. **Dose** is then the amount each time:
  capecitabine 1250 mg/m² twice a day is dose 1250 with two doses per day.
- **Diluent** and **Max per dose**, which caps each calculated dose.
- **Dose level −1** and **Dose level −2**, the reduced doses used when a cycle is dose-reduced. The boxes
  suggest 80% and 60% of the dose.
- **Cycle-specific changes**: press **Add change**, then give the **Phase cycles** it applies to
  (numbered within the phase; the matching overall cycles show underneath, such as "= C1") and a new
  **Dose**, **Days** or **Infusion (min)**, or tick **Omit**. Leave a field blank to keep the phase
  default. A note such as "loading dose" is shown wherever the change appears. With no changes the line
  reads "Same dose and days every cycle."

### The cycle matrix

Under **Plan Overview**, the **Cycle matrix** tab is a grid of drugs against cycles, grouped under the
phase names. Each cell shows the dose and days for that cycle; a dash means the drug is not in that
phase, and **omit** means it is left out that cycle.

Click a cell to change that one cycle: set **Dose**, **Days** or **Infusion (min)**, tick **Omit this
cycle**, add a **Note**, and press **Apply**. A changed cell is tinted amber. **Reset** puts it back to the
phase default. This writes the same cycle-specific change as the drug line's extras.

### Day-by-day schedule

The **Day-by-day schedule** tab lists every treatment day counted from Day 1 of Cycle 1: **Day**,
**Week**, `C2 D8` with its phase dot, the phase name and each drug's dose, route, infusion time and
diluent. A changed dose is in amber. The top line totals the treatment days and weeks.

Enter a **Sample start date (optional)** to see calendar dates; a date falling on a weekend is in amber
and marked "weekend". This is only a preview. The patient's real dates are made when a treatment schedule
is started.

**If instead:** pressing **Create Protocol** lists problems under the phases. Each must be fixed first:

- "Add at least one phase."
- "AC: cycles must be at least 1." or "AC: cycle length must be at least 1 day."
- "AC: add at least one drug."
- "AC · Doxorubicin: dose must be greater than 0." or "… choose at least one day."
- "AC · Doxorubicin: day 15 is beyond the 14-day cycle."
- "AC · Doxorubicin: override for cycle 5 is outside this phase (1–4)."

### Edit a protocol

The pencil opens **Edit Protocol** (`/oncology/protocols/{id}/edit`), with the same builder. The
**Protocol Code** is read-only. Editing a protocol does not change treatment schedules already started
from it, because each schedule keeps a copy of the protocol as it was.

## Treatment Schedules

**Treatment Schedules** (`/oncology/treatment-plans`) lists each patient's dated chemotherapy schedule:
**Patient**, **Protocol** (code and number of cycles), **Cancer type**, **Start → end**, **Next
treatment**, **Progress** (a bar with days given out of all treatment days) and **Status**. It opens on
**Active** schedules; change the status filter to see **On hold**, **Completed**, **Cancelled** or all.
Search by patient, MRN, protocol or cancer type. **Day-care worklist** jumps to the
[worklist](#day-care-worklist).

### Start a schedule from a care plan

**Start schedule** (`/oncology/treatment-plans/new`) turns an active care plan's chemotherapy into dated
treatment days. The usual way in is the calendar button on a care plan: it opens the plan's schedule if
one is active or on hold, and otherwise opens this form with the care plan filled in.

1. Under **Patient & Protocol**, choose the **Care plan**. Only active care plans are offered. The
   patient shows underneath.
2. The **Protocol** is filled from the care plan's chemotherapy modality; you can choose another protocol
   for the same cancer type. Its phases show underneath, such as `AC 4×14d → Paclitaxel 4×14d · 8 cycles`.
3. Under **Start Date & Dosing Basis**, set the **C1 D1 date** (today, or the care plan's planned start
   if that is later), **Height (cm)** and **Weight (kg)**. **BSA (Mosteller)** is worked out as you type.
   **CrCl (mL/min)** is required, and marked "Needed for AUC dosing", when any drug is dosed by AUC
   (carboplatin, for example); otherwise it is optional.
4. Check the **Schedule Preview**, which now shows the patient's real dates, with weekends in amber. When the
   care plan asks for fewer cycles than the protocol has, only those cycles are scheduled.
5. Press **Generate schedule**.

**Check:** the schedule opens, with one card per cycle.

**If instead:**

- "This care plan already has an active schedule — open it instead of starting another." Follow the link
  rather than starting a second schedule.
- **Generate schedule** stays greyed out until a care plan, protocol, a valid date, height and weight (and
  CrCl where needed) are filled.
- The server's refusal shows in red above the buttons, for example "Protocol has no regimen".

### The schedule

**Treatment Schedule** (`/oncology/treatment-plans/{id}`) is headed with the patient, MRN and protocol.
The summary card shows:

- **Status**, **Start → end** and **Next treatment** (date, cycle and day).
- **Progress**: treatment days given out of those still counted (skipped and cancelled days are left
  out).
- **Dosing basis**: BSA, weight, height and CrCl.

Below it is one card per cycle, edged in its phase colour: **Cycle 3**, the phase tag, "cycle 1 of 4 ·
starts 12 Nov", and an amber "delayed +7d" tag with the reason if it was delayed. A cycle whose days are
all given, skipped or cancelled is faded.

Each card lists the treatment days in that cycle:

- the date (amber on a weekend; the row is tinted and says "today" on the day itself) and `C3 D1`;
- the day's status;
- each chemo drug with the patient's calculated dose; a skipped or cancelled day is struck through;
- "needs attention" in amber when a dose carries a warning (see the day sheet);
- **Day sheet**, the order button and a **⋯** menu.

Only an **Active** schedule can be changed. On hold, completed and cancelled schedules are read-only.

### Day sheet

**Day sheet** opens a side panel for that day, headed with the date, cycle, day, phase, BSA and status,
and a link to the chemo order if there is one. It lists, in order:

- **Before treatment**: the lab checks from the protocol's lab prerequisites, on the first treatment day
  of each cycle.
- **Administration sequence**: pre-medications and hydration, then each chemo drug in turn, each with
  its time. Enter the **Chair start** time and every step shows its clock time as well as its offset
  from the start. Each drug shows the calculated dose, route and infusion time, the protocol dose it
  came from, the dose level, the diluent to prepare it in, "capped at max dose" where the cap applied,
  and any note.
- **Supportive care / take-home**, on the first day of each cycle.

A warning in amber explains a dose that needs checking:

- "BSA unavailable", "Weight unavailable" or "CrCl needed for Calvert (AUC) dosing": the measurement the
  formula needs is missing, so no dose could be worked out. Use **Update measurements**.
- "No dose level -1 defined — full dose used": the cycle is dose-reduced but the protocol gives no
  reduced dose for this drug. A drug with no dose levels at all (trastuzumab, for example) is never
  reduced and shows no warning.

Pre-medications and supportive care are free text on the protocol, so they appear on every treatment day
(or every first day of a cycle) rather than against particular drugs.

### Delay a cycle

1. On the cycle card, press **Delay**.
2. Enter **Delay by (days)** (1 to 90; default 7) and a **Reason** (required), such as "ANC 900 — count
   recovery".
3. Press **Delay cycle 3 and later**.

That cycle and every later cycle move back by that many days. The card shows the amber "delayed" tag.

**If instead:** **Delay** is greyed out ("Cancel this cycle's orders before delaying") once any day in
the cycle is ordered or given. The server also refuses when a later day is already ordered or given:
"C4 D1 is already ordered; cancel its order before delaying". Cancel that order first.

### Change the dose level

Choose **DL 0**, **DL −1** or **DL −2** under **Dose level** on the cycle card. With **and later
cycles** ticked (the default), every later cycle takes the same level. Doses are recalculated from the
protocol's dose levels for days not yet given and orders not yet approved; approved orders and given days
keep their dose. An order that is re-dosed must have its BSA and dose checks ticked again. The control is greyed out on a finished cycle.

### Hold, skip or restore a day

The **⋯** menu on a day without an order offers **Hold this day**, **Skip (omit) this day** and
**Restore to planned**, depending on its current status. Holding and skipping ask for a reason, which then
shows on the day. A held day can still be ordered later; a
skipped day drops out of the progress count.

**If instead:** "This day is ordered; change it through its chemo order". Once an order exists the day
follows the order: hold or cancel the order instead.

### Create the order for a day

Press **Create order** on a **planned** or **held** day. The chemo order is made with the cycle, day,
date, BSA, weight, height, CrCl and dose level, and the day becomes **ordered**. The button then reads
**Order · pending** (or the order's current status) and opens the order.

From then on the day follows the order: completing the order marks the day **given**, holding it marks it
**held**, and cancelling it frees the day back to **planned**.

**If instead:** "An order already exists for this day", "Cannot order a skipped day", or "Treatment plan
is on_hold". Errors on this screen show in red at the top.

### Update measurements and plan status

On an active schedule the summary card has:

- **Update measurements**: change **Height (cm)**, **Weight (kg)** or **CrCl (mL/min)** and press
  **Recalculate doses**. Doses change for days not yet given and for orders not yet approved.
- **Put on hold**, with a reason: its open orders are held too. **Resume plan** reopens the schedule; resume
  each held order as well, and have it approved again.
- **Mark completed**, once every day has been given, skipped or cancelled.
- **Cancel plan**, with a reason: its remaining days and open orders are cancelled too. This cannot be undone.

## Chemo Orders

**Chemo Orders** (`/oncology/orders`) lists every order: **Patient**, **Protocol**, **Cancer Type**,
**Cycle / Day** (such as `C2 D1`), **Scheduled**, **BSA** and **Status**. Click a row to open it. Filter
by status and search by patient, MRN, protocol or cancer type.

Most orders are made from a treatment schedule with **Create order**. **New Order** makes one by hand.

### New order by hand

**Go to:** **New Order** (`/oncology/orders/new`).

1. Pick the patient and the diagnosis.
2. **Care Plan (Optional)**: an active care plan with a chemo protocol is linked for you, and its
   **Planned protocol** shows. Choose **— No care plan —** to leave it unlinked.
3. **Protocol**: filled from the care plan; otherwise choose one for the diagnosis's cancer type. The
   summary shows the cycles, drugs, emetogenic risk, which phase and drugs the entered cycle uses, the lab
   prerequisites and pre-meds.
4. **Patient Biometrics**: enter **Weight (kg)** and **Height (cm)**; **BSA (m²)** is worked out for you,
   and you can overwrite it. Add **Creatinine Clearance**, **Hepatic Function** (Child-Pugh A to C) and
   **Renal Function** if relevant.
5. **Cycle Details**: **Cycle Number**, **Day Number** and **Scheduled Date** (all required).
6. **Calculated Doses** lists each drug given on that cycle and day: its **Protocol Dose**, the **Dose to
   Give** and how it was worked out, route and infusion time.
7. **Dose Adjustments**: **Add** a drug, the percentage of the dose to give (1 to 100) and the reason. The
   doses above are recalculated.
8. **Pre-Chemo Safety Checklist**: tick what has been done (consent, allergies, labs reviewed and in
   range, weight/BSA verified today, doses verified, pre-meds ordered) and fill in **Consent Date**,
   **Allergies Summary** and **Labs Date**. Add notes.
9. Press **Submit Order**.

**Check:** the order is listed as **pending**.

**If instead:** the screen says why no dose can be given, for example that the cycle is past the end of the
protocol, that the protocol does not treat on that day, or that creatinine clearance is needed for
carboplatin. The order cannot be submitted until every dose is calculated.

### Work an order

**Chemo Order** (`/oncology/orders/{id}`) is headed with the protocol, cycle, day, date and status, and
shows the patient and diagnosis banners. Below the action card are the **Order Summary**, the **Protocol
Regimen** for that cycle, the **Pre-Chemo Safety Checklist** as ticks and crosses, any **Dose
Adjustments**, and **Workflow History** (**Ordered**, **Approved**, **Verified**, **Administered**, each
with its time).

The action card changes with the status:

1. **Draft**: press **Submit for Approval** to make the order **pending**.
2. **Pending**: **Pharmacist / Physician Approval**. Review the order, then press **Approve Order**.
   **Approve Order** stays disabled until:
   - someone other than the ordering clinician is signed in ("You placed this order. A second clinician
     must approve it."); and
   - the **Pre-Chemo Safety Checklist** has consent, allergies, labs reviewed, labs in range, weight/BSA
     and doses ticked ("Pre-chemo checklist incomplete: …"). Use **Edit** on the checklist card, tick the
     items and press **Save Checklist**. Orders created from a treatment schedule day start with an empty
     checklist, so this step is always needed for them. **Pre-medications ordered** is optional.
3. **Approved**: the person who approved the order cannot verify it ("You approved this order. Bedside
   verification must be done by someone else."). Press **Start Drug Prep & Verification**, then:
   - **Step 1 — Pharmacist Drug Preparation**: for each drug, **Prepared by**, **Prepared at**, **Lot
     number** and **Expiry date** (all required; an expired drug is refused), **Diluent** and **Final
     volume (mL)**;
   - **Step 2 — Nurse Bedside Verification (5 Rights)**: tick all nine checks (identity, drug, dose,
     route, time, expiry, allergy, IV line, patient educated). Until then the screen says "All checklist
     items must be confirmed before verifying.";
   - **Step 3 — Second Nurse / Independent Check**: choose the second verifier from the staff list. Only
     staff who have a user account appear (you are left out); if nobody is listed, ask an administrator
     to link a user to that staff member. With
     dual sign-off on (the default, set by the **oncology.chemo.require_dual_sign** configuration) this is
     required, and it must be someone other than you, the approver and the ordering clinician;
   - press **Complete Verification**. **Back** leaves without saving.
4. **Verified**: **Ready for Administration**. Press **Start Administration**. With dual sign-off on, an
   order can only be started once it is verified by two people. With it off, an approved order can be
   started without verification.
5. **In progress**: **Administration In Progress**, with the start time. For each drug, start it, pause and
   resume it with a reason, and complete it; each press stamps the time, which you can correct. **Stop** ends
   a drug early and **Not given** records one that was never started; both ask for a reason. Enter the **Dose
   given**, **Rate (mL/hr)** and **IV access site**. Under **Adverse
   Reactions**, **Report Reaction** adds the drug, CTCAE grade (1 Mild to 5 Fatal), type and
   description; the worst grade shows as a tag (yellow for 1–2, orange for 3, red for 4–5). Press **Save
   Progress** (or **Save Reactions**) as you go.
6. When every drug has been given or stopped, press **Complete Day 1** (the button names the day), check
   what was given, add **Completion Notes** and press it again. The screen lists anything still missing, such as "Cisplatin: dose
   actually given".

**Check:** the card reads **Cycle 2 Day 1 Completed**, with the administration time and a reactions summary. This closes that
day only; a cycle is complete when all its days are.
The treatment day on the schedule is now **given**. The read-only **Nurse Verification Record**, **Drug
Preparation Record**, **Administration Timeline** and **Adverse Reactions (CTCAE)** appear below.

### Hold or cancel an order

While an order is pending, approved or verified, the action card has **Hold** and **Cancel**. Each asks
for a reason; confirm with **Hold Order** or **Cancel Order**. The reason is added to the order's notes. Holding marks the treatment day **held**; cancelling
frees the day so a new order can be made. A held order shows "Order is on hold." with **Resume** and
**Cancel Order**. **Resume** also asks for a reason, and sends the order back to **pending** and clears its approval and
verification, so it has to be approved and verified again; the treatment day goes back to **ordered**.
An order that is being given cannot be cancelled: hold it first. Completed and cancelled orders cannot be
held or cancelled.

If an action is refused, the reason shows in red above the action card.

## Day-care Worklist

**Day-care Worklist** (`/oncology/day-care`) is everything scheduled on one date, across all patients,
from the treatment schedules. It opens on today. Use the arrows, the date box or **Today** to move; the
line beside them counts patients and chemo preparations. **Print** prints the page.

The **Administration** tab has a card per patient: name (linking to their schedule), MRN, protocol,
`C2/8 D1`, BSA, dose level if reduced, the phase tag, the day's status, and the order button (**Order ·
approved**, for example) or "No order yet". Under it is the patient's [day sheet](#day-sheet), without
the chair start time.

The **Pharmacy prep** tab is a table of every chemo drug to prepare: **Patient**, **Protocol** (with
cycle and day), **Drug**, **Dose** (with any warning in amber), **Basis** (protocol dose, dose level,
"capped"), **Diluent**, **Route / infusion** and **Order** status. **Totals by drug** underneath adds up
how many of each drug and the total dose for the day, counting every dose of a drug taken more than once.
Held days are left out.

"No chemotherapy scheduled on this date." means no treatment day falls on it.

## Radiation Therapy

**Radiation Oncology** (`/oncology/radiation`) lists radiation prescriptions: **Patient**, **Rx #**,
**Intent**, **Modality / Technique**, **Dose** (total, with Gy per fraction), **Fractions**, **Start
Date** and **Status**. Status is **DRAFT** grey, **APPROVED** blue, **ACTIVE** green, **COMPLETED** in
the primary colour, **CANCELLED** red. Search by patient, MRN or Rx number and filter by status.

### New prescription

**Go to:** **New Prescription** (`/oncology/radiation/new`).

1. Pick the patient and the diagnosis.
2. **Intent & Site**: the intent, the **Treatment Site** and, for a paired site such as breast or lung, the
   **Laterality**.
3. **Modality & Technique**: **Modality** (PHOTON, ELECTRON, PROTON, BRACHY) and **Technique** (3DCRT,
   IMRT, VMAT, SBRT, SRS, ELECTRON, HDR, LDR).
4. **Dose Prescription**: **Total Dose (Gy)** and **Dose / Fraction (Gy)**. **Planned Fractions** is
   worked out from them. The three must agree. Tick **Concurrent chemotherapy** if it applies.
5. **Schedule**: the **Planned Start Date** and the **Treatment Days**: Monday to Friday, twice daily (with
   the least hours between the two fractions), alternate days, every N days or selected weekdays. Under
   **Holidays and machine downtime**, add each date to skip. The preview lists every date and the end date.
6. Press **Create Prescription**. It is saved as a **draft** and numbered for you.

A line above the button lists anything still needed.

### Work a prescription

**Radiation Prescription** (`/oncology/radiation/{id}`) shows the **Prescription Details** and a
collapsible section for each stage:

1. **Approve Prescription** (on a draft), by someone other than the prescriber. **Activate (Start
   Treatment)** comes later: it needs a completed simulation, an approved plan and every fraction scheduled.
   "Before treatment can start" lists what is missing. **Cancel Prescription** asks for a reason.
2. **CT Simulation**: **Add Simulation** records the date, **Patient Position**, **Immobilization
   Device**, **Scan Region**, **Setup Reference / Isocentre**, **Contrast used**, **Tattoo marking done**
   and notes. Press **Save Simulation**.
3. **Treatment Plan**: **Add Plan** records the planning system, **Treatment Machine**, the simulation it
   uses and notes (**Save Plan**). Tick **Contouring** and **Physics QA** when they are done, then **Approve
   Plan**.
4. **Fractions** (once there is a plan): **Generate Fractions** schedules every fraction the prescription
   asks for, from the start date and on the treatment days you choose. The number and dose come from the
   prescription. The heading counts fractions delivered. On a scheduled fraction:
   - **Deliver** (while the prescription is active) records the time, dose and machine. A dose other than
     planned needs a reason, and the course cannot go above the prescribed total;
   - **Move** gives that one fraction a new date;
   - **Missed** asks for a reason and adds a make-up fraction after the last one, on a date you choose, or
     not at all.
5. **On-Treatment Reviews**: **Add Review** with **Review Date** (required), **Week Number**, **Toxicity
   Grade (CTCAE)**, **Pain Score (0–10)**, **Weight (kg)**, **Treatment break required** and notes (**Save
   Review**).
6. **Completion Summary**: on an active prescription, **Record Completion** with the completion date,
   interruptions, acute toxicity, response assessment plan and follow-up plan. The delivered dose and
   fractions are added up for you; ending short of the prescription needs a reason. **Save Completion
   Summary** completes the prescription.

## Catalogs

**Oncology Catalogs** (`/oncology/catalogs`) holds the reference lists the registry and protocol forms
pick from, on four tabs. Each list can be searched, and inactive entries are hidden unless you tick
**Show inactive**.

- **Cancer Types**: **Code** (UPPER_SNAKE_CASE, unique per hospital, such as `BREAST_CA`), **Name**,
  **Category**, **Status**. **Add Cancer Type**.
- **Primary Sites**: **ICD-O Code** (such as `C50.9`), **Site Name**, **Body System**, **Laterality**,
  **Mapping**, **Status**. **Add Site**.
- **Site Mappings**: which sites belong to which cancer type, and which is the **Default**. **Add
  Mapping** picks the cancer type and site, with **Mark as default site for this cancer type**. **Set
  default** changes the default; the bin removes a mapping. These mappings decide which sites the
  registry form offers.
- **Histologies**: **Morphology Code** (ICD-O-3, such as `8500/3`), **Name**, **Behavior**, **Status**.
  **Add Histology**; choosing a **Behavior Code** fills the **Behavior Name**.

The pencil edits an entry (its code cannot be changed once created); **Deactivate** hides it from the
forms without deleting it, and **Activate** brings it back.

## Cancer Timeline

**Cancer Timeline** (`/oncology/timeline`) first asks you to "Select a patient to view their complete
cancer journey": search the registered patients by name or MRN and press **View Timeline**.

### A patient's timeline

The patient's timeline (`/oncology/timeline/{patientId}`) opens with the patient's name, MRN and cancer
type, the **Diagnosed** date, how far into the journey they are (**Day N**, counting the diagnosis day as
day 0) and the **Latest** event.

**Treatment journey** below it draws the whole journey on one time line, from the first event to today:
one row each for **Diagnosis & planning**, **Surgery**, **Chemotherapy**, **Radiotherapy**, **Response &
follow-up** and **Notes** (only the rows the patient has). A chemo or radiotherapy course is a bar with a
tick for each cycle or session; a cycle that was held or deferred has an amber tick. Other events are
dots, larger for major milestones. A dashed line marks today. Select a bar or dot to jump to it in the
list below. On a narrow screen the chart scrolls sideways.

The list below starts with anything **Upcoming** (for example a scheduled tumour board), then **Today**,
then the events **newest first**, under a heading for each month. Each event shows its date and its day of
the journey; a course shows its date range and is filed under the month it ended. Events are coloured by
category: **Diagnosis**, **Staging**, **Tumor Board**, **Care Plan**, **Chemotherapy**, **Radiation**,
**Surgery**, **Response**, **Follow-up** and **Note**. The sessions of a chemo or radiotherapy course are
grouped into one card; open it to see them, latest first. Major milestones have a ring round their dot;
warnings (a held chemo, for example) amber; adverse events red.

Events are added automatically as records are made: diagnoses, staging, tumour board cases and
decisions, care plans, chemo started, completed and held, and radiation. Where an event has a source, its
card opens it (the staging, the order, the prescription…).

- Press a category (**Diagnosis**, **Chemotherapy**…) above the list to hide or show it, in the list and
  the chart; use **From** and **To** to limit the dates. **Clear filters** resets both.
- **Add Event** (or **Add a manual note**) records something with no workflow of its own: a **Date**,
  **Category** (**Note**, **Surgery**, **Response Assessment**, **Follow-up**), **Title**, **Description**,
  an optional diagnosis, and **Mark as major milestone**. Press **Add Event**.
- Only manually added events can be deleted, with the bin on their card.
- **Print Summary** prints the timeline.

The back arrow goes to the [Patient Cancer Profile](#patient-cancer-profile).

## Not live yet

- Care plans cannot be revised from the screens. The **Revised** status can be filtered but not set.
- A deactivated chemo protocol cannot be reactivated from the screens.
- The stage is not worked out from T, N and M; the screen only stops combinations that cannot be right.
