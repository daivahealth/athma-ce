import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStaging, normalizeStageGroup, normalizeSystem, normalizeTnm, stageOptions, systemsForCancerType, tnmLabel } from './staging-rules';

const tnm = (t: string, n: string, m: string, stage: string, cancer = 'Breast Cancer') =>
  checkStaging({ stagingSystem: 'AJCC TNM', stagingEdition: '8th', tCategory: t, nCategory: n, mCategory: m, stageGroup: stage }, cancer);

test('categories are stored without their letter', () => {
  assert.equal(normalizeTnm('T', 'cT3'), '3');
  assert.equal(normalizeTnm('T', 'Tis'), 'is');
  assert.equal(normalizeTnm('N', 'pn1a'), '1a');
  assert.equal(normalizeTnm('M', 'x'), 'X');
  assert.equal(normalizeTnm('T', 'T9'), undefined);
  assert.equal(tnmLabel('T', 'T2'), 'T2');
});

test('stage groups are Roman', () => {
  assert.equal(normalizeStageGroup('Stage 3a'), 'IIIA');
  assert.equal(normalizeStageGroup('iv'), 'IV');
  assert.equal(normalizeStageGroup('V'), undefined);
  assert.equal(normalizeSystem('AJCC'), 'AJCC TNM');
});

test('every offered stage is accepted', () => {
  for (const s of systemsForCancerType('')) {
    for (const o of stageOptions(s.value)) assert.equal(normalizeStageGroup(o, s.kind), o, `${s.value} ${o}`);
  }
});

test('stage must agree with TNM', () => {
  assert.equal(tnm('3', '1', '0', 'IIIA').conflicts.length, 0);
  assert.equal(tnm('2', '0', '1', 'II').conflicts.length, 1);
  assert.equal(tnm('1', '0', '0', 'IV').conflicts.length, 1);
  assert.equal(tnm('3', '1', '0', '0').conflicts.length, 1);
  assert.equal(tnm('is', '0', '0', '0').conflicts.length, 0);
  // Young patients with differentiated thyroid cancer are stage II with metastasis
  assert.equal(tnm('1', '0', '1', 'II', 'Papillary thyroid carcinoma').conflicts.length, 0);
});

test('system must suit the cancer, and TNM be complete', () => {
  assert.match(checkStaging({ stagingSystem: 'FIGO', stagingEdition: '2018', stageGroup: 'IB1' }, 'Prostate Cancer').errors.join(), /not used for/);
  assert.equal(checkStaging({ stagingSystem: 'FIGO', stagingEdition: '2018', stageGroup: 'IB1' }, 'Cervical Cancer').errors.length, 0);
  assert.equal(tnm('', '0', '0', 'I').errors.length, 1);
  assert.match(checkStaging({ stagingSystem: 'AJCC TNM', tCategory: '1', nCategory: '0', mCategory: '0' }, 'Breast Cancer').errors.join(), /Edition/);
});

test('leukaemia and bulky lymphoma have a place in the codes', () => {
  assert.ok(systemsForCancerType('Chronic Myeloid Leukemia (CML)').some((s) => s.value === 'CML phase'));
  assert.deepEqual(checkStaging({ stagingSystem: 'Phase (ELTS)', stageGroup: 'Chronic phase' }, 'Chronic Myeloid Leukemia (CML)').errors, []);
  assert.deepEqual(checkStaging({ stagingSystem: 'Risk group', stageGroup: 'High risk' }, 'Acute Lymphoblastic Leukemia (ALL)').errors, []);
  const bulky = checkStaging({ stagingSystem: 'Lugano', stageGroup: 'II (bulky)' }, 'Diffuse Large B-Cell Lymphoma (DLBCL)');
  assert.deepEqual([bulky.errors, bulky.values.stageGroup], [[], 'II bulky']);
});
