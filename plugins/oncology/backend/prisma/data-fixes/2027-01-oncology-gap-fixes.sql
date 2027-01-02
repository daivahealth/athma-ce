-- Brings oncology records saved before January 2027 in line with the current rules.
-- Run once per clinical database, after `npm run db:push`. Safe to run again.
--
--   psql "$CLINICAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f 2027-01-oncology-gap-fixes.sql
--
-- It changes how values are written, never what they mean. Rows it cannot convert
-- with certainty are left alone and listed at the end for a person to review.

BEGIN;

-- 1. Staging: one code per system; T, N and M without their letter ("cT3" → "3").
WITH coded AS (
  SELECT id, CASE lower(regexp_replace(staging_system, '[^A-Za-z0-9]', '', 'g'))
      WHEN 'ajcc' THEN 'AJCC TNM' WHEN 'ajcc7' THEN 'AJCC TNM' WHEN 'ajcc8' THEN 'AJCC TNM' WHEN 'ajcc9' THEN 'AJCC TNM'
      WHEN 'tnm' THEN 'AJCC TNM' WHEN 'ajcctnm' THEN 'AJCC TNM'
      WHEN 'uicc' THEN 'UICC TNM' WHEN 'uicctnm' THEN 'UICC TNM'
      WHEN 'annarborlugano' THEN 'Lugano'
      WHEN 'riss' THEN 'R-ISS' WHEN 'ipssr' THEN 'IPSS'
      WHEN 'eln2017' THEN 'ELN' WHEN 'eln2022' THEN 'ELN'
      WHEN 'whocns2016' THEN 'WHO CNS' WHEN 'whocns2021' THEN 'WHO CNS'
      WHEN 'phaseelts' THEN 'CML phase'
      ELSE staging_system END AS system,
    -- The edition sometimes sat in the system name ("AJCC8", "ELN 2022")
    substring(staging_system FROM '(?:20[0-9]{2}|[6-9])$') AS in_name
  FROM plugin_oncology.tumor_staging
)
UPDATE plugin_oncology.tumor_staging s SET
  staging_edition = COALESCE(NULLIF(trim(s.staging_edition), ''), CASE WHEN length(c.in_name) = 1 THEN c.in_name || 'th' ELSE c.in_name END),
  staging_system = c.system,
  updated_at = NOW()
FROM coded c
WHERE c.id = s.id AND c.system IS DISTINCT FROM s.staging_system;

-- Lymphoma staged by Ann Arbor with "Lugano" given as its edition is the Lugano system
UPDATE plugin_oncology.tumor_staging SET staging_system = 'Lugano', staging_edition = NULL, updated_at = NOW()
WHERE staging_system = 'Ann Arbor' AND staging_edition ILIKE 'lugano%';

UPDATE plugin_oncology.tumor_staging SET staging_edition = substring(staging_edition FROM '^[6-9]') || 'th', updated_at = NOW()
WHERE staging_system IN ('AJCC TNM', 'UICC TNM') AND staging_edition ~* '^[6-9](th)?( ?(ed|edn|edition)\.?)?$' AND staging_edition !~ '^[6-9]th$';

UPDATE plugin_oncology.tumor_staging SET staging_type = 'pathological', updated_at = NOW() WHERE staging_type = 'pathologic';

UPDATE plugin_oncology.tumor_staging SET
  t_category = regexp_replace(t_category, '^\s*y?[cpra]?T', '', 'i'),
  n_category = regexp_replace(n_category, '^\s*y?[cpra]?N', '', 'i'),
  m_category = regexp_replace(m_category, '^\s*y?[cpra]?M', '', 'i'),
  updated_at = NOW()
WHERE t_category ~* '^\s*y?[cpra]?T' OR n_category ~* '^\s*y?[cpra]?N' OR m_category ~* '^\s*y?[cpra]?M';

UPDATE plugin_oncology.tumor_staging SET stage_group = regexp_replace(stage_group, '^R-?ISS\s+', '', 'i'), updated_at = NOW()
WHERE staging_system IN ('R-ISS', 'ISS') AND stage_group ~* '^R-?ISS\s+';
UPDATE plugin_oncology.tumor_staging SET stage_group = regexp_replace(stage_group, '\s*\(bulky\)$', ' bulky'), updated_at = NOW()
WHERE staging_system IN ('Lugano', 'Ann Arbor') AND stage_group LIKE '%(bulky)';

-- The same letters on staging events of the patient timeline showed as "TcT3"
UPDATE plugin_oncology.cancer_timeline_events SET metadata = metadata || jsonb_strip_nulls(jsonb_build_object(
  'tCategory', regexp_replace(metadata->>'tCategory', '^\s*y?[cpra]?T', '', 'i'),
  'nCategory', regexp_replace(metadata->>'nCategory', '^\s*y?[cpra]?N', '', 'i'),
  'mCategory', regexp_replace(metadata->>'mCategory', '^\s*y?[cpra]?M', '', 'i')))
WHERE event_type = 'staging'
  AND (metadata->>'tCategory' ~* '^\s*y?[cpra]?T' OR metadata->>'nCategory' ~* '^\s*y?[cpra]?N' OR metadata->>'mCategory' ~* '^\s*y?[cpra]?M');

-- 2. Radiation: the old form stored the patient id as the encounter id; blank Rx numbers.
UPDATE plugin_oncology.radiation_prescriptions SET encounter_id = NULL, updated_at = NOW() WHERE encounter_id = patient_id;
UPDATE plugin_oncology.radiation_prescriptions SET prescription_number = NULL, updated_at = NOW() WHERE trim(prescription_number) = '';

-- 3. Chemo orders made from a schedule: link them to it and keep the doses they were made with.
UPDATE plugin_oncology.chemo_orders o SET
  treatment_plan_id = COALESCE(o.treatment_plan_id, d.treatment_plan_id),
  items = CASE WHEN o.items = '[]'::jsonb THEN d.items ELSE o.items END,
  updated_at = NOW()
FROM plugin_oncology.treatment_days d
WHERE d.chemo_order_id = o.id AND d.tenant_id = o.tenant_id
  AND (o.treatment_plan_id IS NULL OR (o.items = '[]'::jsonb AND d.items <> '[]'::jsonb));

COMMIT;

-- ── For review ─────────────────────────────────────────────────────────────
\echo
\echo 'Protocol lines whose unit does not match how the dose was set to be calculated.'
\echo 'The unit now decides. Check each one before the protocol is used again:'
SELECT p.code, p.is_active, l->>'drug' AS drug, l->>'dose' AS dose, l->>'unit' AS unit, l->>'doseFormula' AS was_calculated_by
FROM plugin_oncology.chemo_protocols p
CROSS JOIN LATERAL (
  SELECT d AS l FROM jsonb_array_elements(p.phases) ph, jsonb_array_elements(ph->'drugs') d
  UNION ALL
  SELECT d FROM jsonb_array_elements(p.regimen) d WHERE p.phases = '[]'::jsonb
) lines
WHERE l->>'doseFormula' IS DISTINCT FROM CASE
  WHEN l->>'unit' ~* '/\s*(m²|m2|m\^2)\s*$' THEN 'bsa' WHEN l->>'unit' ~* '/\s*kg\s*$' THEN 'weight'
  WHEN l->>'unit' ~* '^\s*auc\s*$' THEN 'auc' ELSE 'fixed' END
ORDER BY 1, 3;

\echo 'Oral drugs with no doses per day set. Set "Doses per day" if they are taken more than once:'
SELECT DISTINCT p.code, p.is_active, l->>'drug' AS drug, l->>'dose' AS dose, l->>'unit' AS unit
FROM plugin_oncology.chemo_protocols p
CROSS JOIN LATERAL (
  SELECT d AS l FROM jsonb_array_elements(p.phases) ph, jsonb_array_elements(ph->'drugs') d
  UNION ALL
  SELECT d FROM jsonb_array_elements(p.regimen) d WHERE p.phases = '[]'::jsonb
) lines
WHERE upper(l->>'route') IN ('PO', 'ORAL') AND l->>'dosesPerDay' IS NULL
ORDER BY 1, 3;

\echo 'Stagings that do not follow the current codes, or have metastasis below stage IV. Correct them on the Tumor Staging screen:'
SELECT s.id, s.staging_system, s.staging_edition, s.stage_group, s.t_category AS t, s.n_category AS n, s.m_category AS m, d.cancer_type
FROM plugin_oncology.tumor_staging s
JOIN plugin_oncology.cancer_diagnoses d ON d.id = s.cancer_diagnosis_id
WHERE s.status = 'active' AND s.stage_override_reason IS NULL AND (
  s.staging_system NOT IN ('AJCC TNM', 'UICC TNM', 'FIGO', 'Lugano', 'Ann Arbor', 'Rai', 'Binet', 'R-ISS', 'ISS', 'Durie-Salmon', 'IPSS', 'ELN', 'Risk group', 'CML phase', 'WHO CNS', 'Dukes', 'Gleason', 'Other')
  OR (s.staging_system IN ('AJCC TNM', 'UICC TNM') AND (s.t_category IS NULL OR s.n_category IS NULL OR s.m_category IS NULL OR s.staging_edition IS NULL))
  OR (s.m_category LIKE '1%' AND s.stage_group NOT ILIKE 'IV%' AND d.cancer_type !~* 'thyroid|testi|germ ?cell|seminoma|trophoblast|choriocarcinoma'))
ORDER BY s.staging_system, s.id;

\echo 'Radiation courses whose delivered dose is above the prescription:'
SELECT rp.id, rp.prescription_number, rp.total_dose_gy, SUM(f.delivered_dose_gy) AS delivered_gy
FROM plugin_oncology.radiation_prescriptions rp
JOIN plugin_oncology.radiation_treatment_plans tp ON tp.prescription_id = rp.id
JOIN plugin_oncology.radiation_fractions f ON f.treatment_plan_id = tp.id AND f.status = 'DELIVERED'
GROUP BY rp.id HAVING SUM(f.delivered_dose_gy) > rp.total_dose_gy + 0.5;
