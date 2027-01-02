'use client';

import { useState } from 'react';
import { CheckCircle, Pause, Play, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ToneBadge, type BadgeTone } from '@/components/ui/tone-badge';
import { drugState, type DrugState } from '@/plugins/oncology/lib/administration';
import { formatInstant, fromLocalInput, toLocalInput } from '@/plugins/oncology/lib/datetime-local';
import type { AdministrationDetail } from '@/plugins/oncology/types';
import { ReasonDialog } from './ReasonDialog';

const STATE: Record<DrugState, { label: string; tone: BadgeTone }> = {
  pending: { label: 'Not started', tone: 'slate' },
  infusing: { label: 'Infusing', tone: 'blue' },
  paused: { label: 'Paused', tone: 'amber' },
  completed: { label: 'Completed', tone: 'green' },
  stopped: { label: 'Stopped', tone: 'red' },
};

/**
 * Records what was given, drug by drug: start, pause, resume, complete or stop.
 * `onAction` fires for the one-tap buttons so the record is saved at once;
 * `onChange` covers typing, saved with "Save Progress".
 */
export function AdministrationTracker({ rows, onChange, onAction, disabled }: {
  rows: AdministrationDetail[];
  onChange: (rows: AdministrationDetail[]) => void;
  onAction: (rows: AdministrationDetail[]) => void;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState<{ index: number; kind: 'pause' | 'stop' } | null>(null);
  const patched = (i: number, patch: Partial<AdministrationDetail>) => rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r));
  const now = () => new Date().toISOString();
  const number = (v: string) => (v === '' ? undefined : Number(v));
  const closePause = (d: AdministrationDetail) =>
    d.pauses?.map((p, idx, all) => (idx === all.length - 1 && !p.resumedAt ? { ...p, resumedAt: now() } : p));
  const target = asking ? rows[asking.index] : undefined;

  return (
    <div className="space-y-3">
      {rows.map((d, i) => {
        const state = drugState(d);
        const id = `adm-${d.sequence ?? i}`;
        const unit = d.doseUnit ?? '';
        return (
          <div key={id} className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm">
                <span className="font-medium">{d.drug}</span>
                {d.plannedDose != null && <span className="ml-2 text-muted-foreground">Ordered {d.plannedDose} {unit}</span>}
              </div>
              <ToneBadge tone={STATE[state].tone}>{STATE[state].label}</ToneBadge>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <div className="space-y-1">
                <Label htmlFor={`${id}-start`} className="text-xs">Started at</Label>
                <Input id={`${id}-start`} className="h-8" type="datetime-local" value={toLocalInput(d.startedAt)} onChange={(e) => onChange(patched(i, { startedAt: fromLocalInput(e.target.value) }))} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${id}-end`} className="text-xs">{state === 'stopped' ? 'Stopped at' : 'Completed at'}</Label>
                <Input
                  id={`${id}-end`} className="h-8" type="datetime-local"
                  value={toLocalInput(state === 'stopped' ? d.stoppedAt : d.completedAt)}
                  onChange={(e) => {
                    const at = fromLocalInput(e.target.value);
                    // Clearing a stop time would silently turn a stopped drug back into a running one
                    if (state === 'stopped') { if (at) onChange(patched(i, { stoppedAt: at })); } else onChange(patched(i, { completedAt: at }));
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${id}-dose`} className="text-xs">Dose given{unit ? ` (${unit})` : ''}</Label>
                <Input id={`${id}-dose`} className="h-8" type="number" min={0} step="any" value={d.actualDose ?? ''} onChange={(e) => onChange(patched(i, { actualDose: number(e.target.value) }))} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${id}-rate`} className="text-xs">Rate (mL/hr)</Label>
                <Input id={`${id}-rate`} className="h-8" type="number" min={0} step="any" value={d.ratePerHour ?? ''} onChange={(e) => onChange(patched(i, { ratePerHour: number(e.target.value) }))} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${id}-site`} className="text-xs">IV access site</Label>
                <Input id={`${id}-site`} className="h-8" placeholder="e.g. Right AC" value={d.accessSite ?? ''} onChange={(e) => onChange(patched(i, { accessSite: e.target.value }))} />
              </div>
            </div>
            {!!d.pauses?.length && (
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {d.pauses.map((p) => (
                  <li key={p.pausedAt}>Paused {formatInstant(p.pausedAt)}{p.resumedAt ? `, resumed ${formatInstant(p.resumedAt)}` : ''}: {p.reason}</li>
                ))}
              </ul>
            )}
            {d.stopReason && <p className="text-xs text-destructive">Stopped: {d.stopReason}</p>}
            {state !== 'completed' && state !== 'stopped' && (
              <div className="flex flex-wrap gap-2">
                {state === 'pending' && (
                  <Button size="sm" variant="outline" disabled={disabled} onClick={() => onAction(patched(i, { startedAt: now() }))}>
                    <Play className="mr-1 h-3.5 w-3.5" />Start now
                  </Button>
                )}
                {state === 'infusing' && (
                  <>
                    <Button size="sm" variant="outline" disabled={disabled} onClick={() => onAction(patched(i, { completedAt: now(), actualDose: d.actualDose ?? d.plannedDose ?? undefined }))}>
                      <CheckCircle className="mr-1 h-3.5 w-3.5" />Complete now
                    </Button>
                    <Button size="sm" variant="outline" disabled={disabled} onClick={() => setAsking({ index: i, kind: 'pause' })}>
                      <Pause className="mr-1 h-3.5 w-3.5" />Pause
                    </Button>
                  </>
                )}
                {state === 'paused' && (
                  <Button size="sm" variant="outline" disabled={disabled} onClick={() => onAction(patched(i, { pauses: closePause(d) }))}>
                    <Play className="mr-1 h-3.5 w-3.5" />Resume
                  </Button>
                )}
                <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" disabled={disabled} onClick={() => setAsking({ index: i, kind: 'stop' })}>
                  <Square className="mr-1 h-3.5 w-3.5" />{state === 'pending' ? 'Not given' : 'Stop'}
                </Button>
              </div>
            )}
          </div>
        );
      })}
      <ReasonDialog
        open={!!asking}
        onClose={() => setAsking(null)}
        title={asking?.kind === 'pause' ? `Pause ${target?.drug ?? ''}` : target?.startedAt ? `Stop ${target.drug}` : `${target?.drug ?? ''} not given`}
        description={asking?.kind === 'stop' && target?.startedAt ? 'Record the dose actually given next to the drug afterwards.' : undefined}
        confirmLabel={asking?.kind === 'pause' ? 'Pause' : 'Confirm'}
        destructive={asking?.kind === 'stop'}
        placeholder="e.g. Infusion reaction"
        onConfirm={(reason) => {
          if (!asking || !target) return;
          onAction(patched(asking.index, asking.kind === 'pause'
            ? { pauses: [...(target.pauses ?? []), { pausedAt: now(), reason }] }
            : { stoppedAt: now(), stopReason: reason, pauses: closePause(target) }));
          setAsking(null);
        }}
      />
    </div>
  );
}
