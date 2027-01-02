// Tumour staging codes and checks (pure functions, no imports).
// This file exists twice and must stay identical (a frontend test compares them):
//   plugins/oncology/backend/src/staging-rules.ts
//   frontend/src/plugins/oncology/lib/staging-rules.ts
//
// T, N and M are stored without their letter ("3", "1a", "is", "X"); stage groups
// in Roman form ("IIIA"). There is no stage lookup table here: the checks only
// catch combinations that no edition allows.

export type StagingKind = 'tnm' | 'figo' | 'roman' | 'letter' | 'text';

interface StagingSystem {
  value: string;
  label: string;
  kind: StagingKind;
  /** Suggested editions; an edition is mandatory when this is not empty. */
  editions: string[];
  /** Cancer types it is used for; undefined = every cancer type. */
  cancers?: RegExp;
}

const GYNAE = /cervi|endometri|ovar|uter|vulv|vagin|fallopian|trophoblast|choriocarcinoma|gyna?ec/i;
const LYMPHOMA = /lymphoma|hodgkin|waldenstr|lymphoprolif/i;
const CLL = /\bCLL\b|chronic lymphocytic|\bSLL\b/i;
const MYELOMA = /myeloma|plasma ?cell|plasmacytoma/i;
const MDS = /myelodysplas|\bMDS\b/i;
const CML = /\bCML\b|chronic myel(oid|ogenous)/i;
const ACUTE_LEUKAEMIA = /acute .*leuk|\bA[MP]L\b|\bALL\b/i;
const CNS = /gliom|glioblast|astrocyt|ependym|medulloblast|mening|oligodendro|\bbrain\b|\bCNS\b|spinal cord/i;
const COLORECTAL = /colo|rect|sigmoid|caec|cec(um|al)/i;
const PROSTATE = /prostat/i;
const CUTANEOUS_LYMPHOMA = /cutaneous|mycosis|CTCL/i;
const HAEMATOLOGICAL = /leuk|lymphoma|hodgkin|myeloma|myelodysplas|myeloprolif|waldenstr|plasma ?cell|\b(CLL|CML|AML|APL|ALL|MDS|MPN|SLL)\b/i;

export const STAGING_SYSTEMS: StagingSystem[] = [
  { value: 'AJCC TNM', label: 'AJCC TNM', kind: 'tnm', editions: ['9th', '8th', '7th', '6th'] },
  { value: 'UICC TNM', label: 'UICC TNM', kind: 'tnm', editions: ['9th', '8th', '7th', '6th'] },
  { value: 'FIGO', label: 'FIGO', kind: 'figo', editions: ['2023', '2021', '2018', '2014', '2009', '2000'], cancers: GYNAE },
  { value: 'Lugano', label: 'Lugano (lymphoma)', kind: 'roman', editions: [], cancers: LYMPHOMA },
  { value: 'Ann Arbor', label: 'Ann Arbor (lymphoma)', kind: 'roman', editions: [], cancers: LYMPHOMA },
  { value: 'Rai', label: 'Rai (CLL)', kind: 'roman', editions: [], cancers: CLL },
  { value: 'Binet', label: 'Binet (CLL)', kind: 'letter', editions: [], cancers: CLL },
  { value: 'R-ISS', label: 'R-ISS (myeloma)', kind: 'roman', editions: [], cancers: MYELOMA },
  { value: 'ISS', label: 'ISS (myeloma)', kind: 'roman', editions: [], cancers: MYELOMA },
  { value: 'Durie-Salmon', label: 'Durie-Salmon (myeloma)', kind: 'roman', editions: [], cancers: MYELOMA },
  { value: 'IPSS', label: 'IPSS / IPSS-R (MDS)', kind: 'text', editions: [], cancers: MDS },
  { value: 'ELN', label: 'ELN risk (acute leukaemia)', kind: 'text', editions: [], cancers: ACUTE_LEUKAEMIA },
  { value: 'Risk group', label: 'Risk group (acute leukaemia)', kind: 'text', editions: [], cancers: ACUTE_LEUKAEMIA },
  { value: 'CML phase', label: 'Disease phase (CML)', kind: 'text', editions: [], cancers: CML },
  { value: 'WHO CNS', label: 'WHO CNS grade', kind: 'text', editions: [], cancers: CNS },
  { value: 'Dukes', label: 'Dukes (colorectal)', kind: 'letter', editions: [], cancers: COLORECTAL },
  { value: 'Gleason', label: 'Gleason / Grade Group (prostate)', kind: 'text', editions: [], cancers: PROSTATE },
  { value: 'Other', label: 'Other', kind: 'text', editions: [] },
];

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const SYSTEM_ALIASES: Record<string, string> = {
  ajcc: 'AJCC TNM', ajcc7: 'AJCC TNM', ajcc8: 'AJCC TNM', ajcc9: 'AJCC TNM', tnm: 'AJCC TNM', uicc: 'UICC TNM',
  annarborlugano: 'Lugano', riss: 'R-ISS', ipssr: 'IPSS', eln2017: 'ELN', eln2022: 'ELN', whocns2021: 'WHO CNS', whocns2016: 'WHO CNS',
  phaseelts: 'CML phase',
};

const clean = (v: unknown) => String(v ?? '').trim();

export function normalizeSystem(v: unknown): string | undefined {
  const key = squash(clean(v));
  return SYSTEM_ALIASES[key] ?? STAGING_SYSTEMS.find((s) => squash(s.value) === key)?.value;
}

export const stagingSystem = (v: unknown) => STAGING_SYSTEMS.find((s) => s.value === normalizeSystem(v));

/** Systems used for a cancer type. An unknown type gets every system. */
export function systemsForCancerType(cancerType: unknown): StagingSystem[] {
  const type = clean(cancerType);
  if (!type) return STAGING_SYSTEMS;
  const tnmApplies = CUTANEOUS_LYMPHOMA.test(type) || !(HAEMATOLOGICAL.test(type) || CNS.test(type));
  return STAGING_SYSTEMS.filter((s) => (s.kind === 'tnm' ? tnmApplies : !s.cancers || s.cancers.test(type)));
}

/** "8", "8th ed." → "8th"; other text is kept. */
export function normalizeEdition(v: unknown): string | undefined {
  const t = clean(v);
  if (!t) return undefined;
  const m = t.match(/^(\d)(?:st|nd|rd|th)?(?:\s*(?:ed|edn|edition)\.?)?$/i);
  return m ? `${m[1]}th` : t;
}

export type TnmAxis = 'T' | 'N' | 'M';

const TNM_PATTERN: Record<TnmAxis, RegExp> = {
  T: /^(X|0|a|is|[1-4][a-e]?[1-3]?(mi)?)(\([a-z0-9+,\- ]+\))?$/,
  N: /^(X|0|[1-3][a-c]?[1-4]?(mi)?)(\([a-z0-9+,\- ]+\))?$/,
  M: /^(X|0|1[a-e]?[1-3]?)(\([a-z0-9+,\- ]+\))?$/,
};

export const TNM_OPTIONS: Record<TnmAxis, string[]> = {
  T: ['X', '0', 'is', 'a', '1', '1mi', '1a', '1a1', '1a2', '1b', '1b1', '1b2', '1b3', '1c', '2', '2a', '2a1', '2a2', '2b', '2c', '3', '3a', '3b', '3c', '4', '4a', '4b', '4c', '4d'],
  N: ['X', '0', '1', '1mi', '1a', '1b', '1c', '2', '2a', '2b', '2c', '3', '3a', '3b', '3c'],
  M: ['0', '1', '1a', '1b', '1c', '1d', 'X'],
};

/** "cT3", "T3", "pt3" and "3" → "3"; undefined when it is not a valid category. */
export function normalizeTnm(axis: TnmAxis, v: unknown): string | undefined {
  let t = clean(v).replace(/\s+/g, '');
  if (!t) return undefined;
  t = t.replace(new RegExp(`^(?:y?[cpra]|y)?${axis}`, 'i'), '').toLowerCase().replace(/^x/, 'X');
  return TNM_PATTERN[axis].test(t) ? t : undefined;
}

export const tnmLabel = (axis: TnmAxis, v: unknown) => `${axis}${normalizeTnm(axis, v) ?? clean(v)}`;

const ROMAN = ['0', 'I', 'II', 'III', 'IV'];

/** "3A", "Stage 3a", "iiia" → "IIIA"; undefined when it is not a stage of that system. */
export function normalizeStageGroup(v: unknown, kind: StagingKind = 'tnm'): string | undefined {
  const t = clean(v).replace(/^stage\s*/i, '').trim();
  if (!t) return undefined;
  if (kind === 'text') return t.slice(0, 20);
  const s = t.replace(/\s+/g, '');
  if (kind === 'letter') return /^[a-d][1-3]?$/i.test(s) ? s.toUpperCase() : undefined;
  const m = s.match(/^(iv|i{1,3}|[0-4])(.*)$/i);
  if (!m) return undefined;
  const base = /^\d$/.test(m[1]!) ? ROMAN[Number(m[1])]! : m[1]!.toUpperCase();
  const suffix = m[2]!;
  if (base === '0') return /^(a|is)?$/i.test(suffix) ? `0${suffix.toLowerCase()}` : undefined;
  const letter = suffix.match(/^([a-e])?([1-3])?(\([iv]+\))?$/i);
  if (letter) return `${base}${(letter[1] ?? '').toUpperCase()}${letter[2] ?? ''}${(letter[3] ?? '').toLowerCase()}`;
  // Ann Arbor A/B/E/S/X modifiers; FIGO 2023 molecular suffixes
  if (kind === 'roman' && /^\(?bulky\)?$/i.test(suffix)) return `${base} bulky`;
  if (kind === 'roman' && /^[abesx]+$/i.test(suffix)) return base + suffix.toUpperCase();
  if (kind === 'figo' && /^[a-d]?[1-3]?m[a-z0-9]+$/i.test(suffix)) return base + suffix.charAt(0).toUpperCase() + suffix.slice(1);
  return undefined;
}

export const STAGE_GROUP_OPTIONS: Record<Exclude<StagingKind, 'text'>, string[]> = {
  tnm: ['0', '0a', '0is', 'I', 'IA', 'IA1', 'IA2', 'IA3', 'IB', 'IB1', 'IB2', 'IB3', 'IC', 'IS', 'II', 'IIA', 'IIA1', 'IIA2', 'IIB', 'IIC', 'III', 'IIIA', 'IIIA1', 'IIIA2', 'IIIB', 'IIIC', 'IIIC1', 'IIIC2', 'IIID', 'IV', 'IVA', 'IVB', 'IVC'],
  figo: ['I', 'IA', 'IA1', 'IA2', 'IA3', 'IB', 'IB1', 'IB2', 'IB3', 'IC', 'IC1', 'IC2', 'IC3', 'II', 'IIA', 'IIA1', 'IIA2', 'IIB', 'IIC', 'III', 'IIIA', 'IIIA1', 'IIIA2', 'IIIB', 'IIIB1', 'IIIB2', 'IIIC', 'IIIC1', 'IIIC2', 'IV', 'IVA', 'IVB', 'IVC'],
  roman: ['0', 'I', 'IA', 'IB', 'IE', 'II', 'IIA', 'IIB', 'IIE', 'II bulky', 'III', 'IIIA', 'IIIB', 'IV', 'IVA', 'IVB'],
  letter: ['A', 'B', 'C', 'D'],
};
/** Stage choices for a system; empty for systems recorded as text. */
export function stageOptions(system: unknown): string[] {
  const s = stagingSystem(system);
  if (!s || s.kind === 'text') return [];
  if (s.value === 'Rai') return ROMAN;
  if (s.value === 'ISS' || s.value === 'R-ISS') return ['I', 'II', 'III'];
  if (s.value === 'Durie-Salmon') return ['IA', 'IB', 'IIA', 'IIB', 'IIIA', 'IIIB'];
  if (s.value === 'Binet') return ['A', 'B', 'C'];
  return STAGE_GROUP_OPTIONS[s.kind].filter((o) => o !== 'IS');
}

export interface StagingInput {
  stagingSystem?: unknown;
  stagingEdition?: unknown;
  stageGroup?: unknown;
  tCategory?: unknown;
  nCategory?: unknown;
  mCategory?: unknown;
}

export interface StagingCheck {
  /** Coded values to store (null = blank). */
  values: {
    stagingSystem: string | null; stagingEdition: string | null; stageGroup: string | null;
    tCategory: string | null; nCategory: string | null; mCategory: string | null;
  };
  /** Must be corrected. */
  errors: string[];
  /** Stage group contradicts T/N/M; may be saved only with an override reason. */
  conflicts: string[];
}

// Cancers whose stage groups do not follow the general TNM pattern
const M1_BELOW_IV = /thyroid|testi|germ ?cell|seminoma|trophoblast|choriocarcinoma/i;
const ANAPLASTIC_THYROID = /anaplastic.*thyroid|thyroid.*anaplastic/i;

function stageConflicts(stage: string, t: string, n: string, m: string, cancerType: string): string[] {
  const out: string[] = [];
  const isIV = stage.startsWith('IV');
  const tnm = `T${t} N${n} M${m}`;
  if (m.startsWith('1') && !isIV && !M1_BELOW_IV.test(cancerType)) {
    out.push(`${tnm} has distant metastasis, which is stage IV, not ${stage}`);
  }
  if (isIV && /^(is|a|0|[12])/.test(t) && n.startsWith('0') && m.startsWith('0') && !/thyroid/i.test(cancerType)) {
    out.push(`${tnm} has no nodal or distant spread, so it cannot be stage ${stage}`);
  }
  if (isIV && /thyroid/i.test(cancerType) && !ANAPLASTIC_THYROID.test(cancerType) && /^[12]/.test(t) && n.startsWith('0') && m.startsWith('0')) {
    out.push(`${tnm} is stage ${stage} only for anaplastic thyroid cancer`);
  }
  const inSitu = /^(is|a)/.test(t);
  if (stage.startsWith('0') && !((inSitu || t.startsWith('0')) && n.startsWith('0') && m.startsWith('0'))) {
    out.push(`Stage 0 is for in-situ disease only, not ${tnm}`);
  }
  if (inSitu && n.startsWith('0') && m.startsWith('0') && !stage.startsWith('0')) {
    out.push(`${tnm} is in-situ or non-invasive disease (stage 0), not ${stage}`);
  }
  return out;
}

export function checkStaging(input: StagingInput, cancerType?: unknown): StagingCheck {
  const errors: string[] = [];
  const type = clean(cancerType);
  const system = stagingSystem(input.stagingSystem);
  if (!system) errors.push(clean(input.stagingSystem) ? `"${clean(input.stagingSystem)}" is not a known staging system` : 'Staging system is required');
  else if (!systemsForCancerType(type).some((s) => s.value === system.value)) errors.push(`${system.value} is not used for ${type}`);

  const edition = normalizeEdition(input.stagingEdition);
  if (system?.editions.length && !edition) errors.push(`Edition is required for ${system.value}`);

  const axis = (a: TnmAxis, v: unknown) => {
    const code = normalizeTnm(a, v);
    if (clean(v) && !code) errors.push(`"${clean(v)}" is not a valid ${a} category`);
    else if (!code && system?.kind === 'tnm') errors.push(`${a} category is required (use ${a}X when it cannot be assessed)`);
    return code ?? null;
  };
  const t = axis('T', input.tCategory);
  const n = axis('N', input.nCategory);
  const m = axis('M', input.mCategory);

  const stage = normalizeStageGroup(input.stageGroup, system?.kind ?? 'text');
  if (clean(input.stageGroup) && !stage) errors.push(`"${clean(input.stageGroup)}" is not a valid ${system?.value ?? ''} stage`);
  else if (!stage && system && system.kind !== 'tnm') errors.push(`Stage is required for ${system.value}`);

  const comparable = system && (system.kind === 'tnm' || system.kind === 'figo');
  return {
    values: {
      stagingSystem: system?.value ?? null, stagingEdition: edition ?? null, stageGroup: stage ?? null,
      tCategory: t, nCategory: n, mCategory: m,
    },
    errors,
    conflicts: comparable && stage && t && n && m ? stageConflicts(stage, t, n, m, type) : [],
  };
}
