'use client';

import { AlertTriangle } from 'lucide-react';
import { FormField } from '@/components/forms/form-layout';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  TNM_OPTIONS, checkStaging, normalizeEdition, normalizeStageGroup, normalizeSystem, normalizeTnm, stageOptions, stagingSystem,
  systemsForCancerType, tnmLabel, type TnmAxis,
} from '@/plugins/oncology/lib/staging-rules';
import type { TumorStaging } from '@/plugins/oncology/types';

export interface StagingFormValue {
  stagingSystem: string;
  stagingEdition: string;
  stagingType: string;
  stageGroup: string;
  tCategory: string;
  nCategory: string;
  mCategory: string;
  stageOverrideReason: string;
}

export const emptyStaging: StagingFormValue = {
  stagingSystem: '', stagingEdition: '', stagingType: 'clinical', stageGroup: '', tCategory: '', nCategory: '', mCategory: '', stageOverrideReason: '',
};

/** Saved values in the codes the lists use; anything unrecognised is kept so it can be seen and corrected. */
export function stagingFormFrom(s: TumorStaging): StagingFormValue {
  const kind = stagingSystem(s.staging_system)?.kind;
  return {
    stagingSystem: normalizeSystem(s.staging_system) ?? s.staging_system ?? '',
    stagingEdition: normalizeEdition(s.staging_edition) ?? '',
    stagingType: s.staging_type === 'pathologic' ? 'pathological' : s.staging_type ?? 'clinical',
    stageGroup: normalizeStageGroup(s.stage_group, kind) ?? s.stage_group ?? '',
    tCategory: normalizeTnm('T', s.t_category) ?? s.t_category ?? '',
    nCategory: normalizeTnm('N', s.n_category) ?? s.n_category ?? '',
    mCategory: normalizeTnm('M', s.m_category) ?? s.m_category ?? '',
    stageOverrideReason: s.stage_override_reason ?? '',
  };
}

/** Cleared fields go as null so they are blanked, not left as they were. */
export const stagingPayload = (v: StagingFormValue) => ({
  stagingSystem: v.stagingSystem,
  stagingEdition: v.stagingEdition || null,
  stagingType: v.stagingType,
  stageGroup: v.stageGroup || null,
  tCategory: v.tCategory || null,
  nCategory: v.nCategory || null,
  mCategory: v.mCategory || null,
  stageOverrideReason: v.stageOverrideReason.trim() || null,
});

export function stagingReady(v: StagingFormValue, cancerType?: string): boolean {
  const { errors, conflicts } = checkStaging(v, cancerType);
  return !errors.length && (!conflicts.length || !!v.stageOverrideReason.trim());
}

const NONE = '__none';

function Choice({ id, value, options, onChange, format = (o) => o }: {
  id: string; value: string; options: string[]; onChange: (v: string) => void; format?: (o: string) => string;
}) {
  const all = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? '' : v)}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>— Select —</SelectItem>
        {all.map((o) => <SelectItem key={o} value={o}>{format(o)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** Staging system, TNM and stage, limited to what the cancer type and system allow. */
export function StagingFields({ value, onChange, cancerType }: {
  value: StagingFormValue; onChange: (v: StagingFormValue) => void; cancerType?: string;
}) {
  const set = (patch: Partial<StagingFormValue>) => onChange({ ...value, ...patch });
  const systems = systemsForCancerType(cancerType);
  const system = stagingSystem(value.stagingSystem);
  const stages = stageOptions(value.stagingSystem);
  const { errors, conflicts } = checkStaging(value, cancerType);
  const isTnm = system?.kind === 'tnm';
  const showTnm = isTnm || system?.kind === 'figo';

  const changeSystem = (stagingSystemValue: string) => {
    const next = stagingSystem(stagingSystemValue);
    const keepsTnm = next?.kind === 'tnm' || next?.kind === 'figo';
    set({
      stagingSystem: stagingSystemValue,
      // The newest edition most centres use; stage codes differ between systems
      stagingEdition: next?.editions.includes(value.stagingEdition) ? value.stagingEdition : next?.kind === 'tnm' ? '8th' : next?.editions[0] ?? '',
      stageGroup: '',
      ...(keepsTnm ? {} : { tCategory: '', nCategory: '', mCategory: '' }),
    });
  };

  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <FormField id="stagingSystem" label="System" required>
          <Choice id="stagingSystem" value={value.stagingSystem} options={systems.map((s) => s.value)} onChange={changeSystem} format={(o) => systems.find((s) => s.value === o)?.label ?? o} />
        </FormField>
        <FormField id="stagingEdition" label="Edition" required={!!system?.editions.length}>
          {system?.editions.length
            ? <Choice id="stagingEdition" value={value.stagingEdition} options={system.editions} onChange={(v) => set({ stagingEdition: v })} />
            : <Input id="stagingEdition" value={value.stagingEdition} onChange={(e) => set({ stagingEdition: e.target.value })} placeholder="Optional" />}
        </FormField>
        <FormField id="stagingType" label="Staging Type">
          <Select value={value.stagingType} onValueChange={(v) => set({ stagingType: v })}>
            <SelectTrigger id="stagingType"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="clinical">Clinical</SelectItem>
              <SelectItem value="pathological">Pathological</SelectItem>
              <SelectItem value="restaging">Restaging</SelectItem>
              <SelectItem value="recurrence">Recurrence</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>

      {system && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {showTnm && (['T', 'N', 'M'] as TnmAxis[]).map((axis) => {
            const key = `${axis.toLowerCase()}Category` as 'tCategory' | 'nCategory' | 'mCategory';
            return (
              <FormField key={axis} id={key} label={`${axis} Category`} required={isTnm}>
                <Choice id={key} value={value[key]} options={TNM_OPTIONS[axis]} onChange={(v) => set({ [key]: v })} format={(o) => tnmLabel(axis, o)} />
              </FormField>
            );
          })}
          <FormField id="stageGroup" label="Stage" required={!isTnm}>
            {stages.length
              ? <Choice id="stageGroup" value={value.stageGroup} options={stages} onChange={(v) => set({ stageGroup: v })} />
              : <Input id="stageGroup" value={value.stageGroup} maxLength={20} onChange={(e) => set({ stageGroup: e.target.value })} placeholder="e.g. grade or score" />}
          </FormField>
        </div>
      )}

      {system && errors.length > 0 && (
        <p className="text-xs text-muted-foreground">Still needed: {errors.join('; ')}.</p>
      )}
      {conflicts.length > 0 && (
        <div className="space-y-3 rounded-md border border-warning/30 bg-warning/10 p-3">
          <p role="alert" className="flex items-start gap-2 text-sm text-warning">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{conflicts.join('. ')}.</span>
          </p>
          <FormField id="stageOverrideReason" label="Reason for recording this stage" required>
            <Textarea
              id="stageOverrideReason" className="min-h-[60px]" value={value.stageOverrideReason}
              placeholder="e.g. Stage as given in the referring centre's report"
              onChange={(e) => set({ stageOverrideReason: e.target.value })}
            />
          </FormField>
        </div>
      )}
    </>
  );
}
