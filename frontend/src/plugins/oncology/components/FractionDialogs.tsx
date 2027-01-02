'use client';

import { useEffect, useState } from 'react';
import { FormField } from '@/components/forms/form-layout';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useDeliverFraction, useMissFraction, useUpdateRadiationFraction } from '@/plugins/oncology/hooks/use-oncology';
import { fromLocalInput, toLocalInput } from '@/plugins/oncology/lib/datetime-local';
import { formatDate } from '@/plugins/oncology/lib/treatment-day';
import type { RadiationFraction } from '@/plugins/oncology/types';
import { ReasonDialog } from './ReasonDialog';
import { FormError } from './shared';

const plannedOn = (f: RadiationFraction) => (f.planned_date ? `Planned for ${formatDate(f.planned_date)}.` : 'No date planned.');

/** Records what was delivered: when, how much, on which machine. */
export function DeliverFractionDialog({ fraction, onClose }: { fraction: RadiationFraction | null; onClose: () => void }) {
  const deliver = useDeliverFraction();
  const { reset } = deliver;
  const [when, setWhen] = useState('');
  const [dose, setDose] = useState('');
  const [reason, setReason] = useState('');
  const [machine, setMachine] = useState('');
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    if (!fraction) return;
    reset();
    setWhen(toLocalInput(new Date()));
    setDose(fraction.planned_dose_gy != null ? String(Number(fraction.planned_dose_gy)) : '');
    setReason('');
    setMachine(fraction.treatment_machine ?? '');
    setVerified(false);
  }, [fraction, reset]);
  if (!fraction) return null;

  const planned = Number(fraction.planned_dose_gy);
  const differs = Number(dose) !== planned;
  const ready = when && Number(dose) > 0 && verified && (!differs || reason.trim());

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !deliver.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Deliver fraction {fraction.fraction_number}</DialogTitle>
          <DialogDescription>{plannedOn(fraction)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField id="deliveredAt" label="Delivered at" required>
              <Input id="deliveredAt" type="datetime-local" max={toLocalInput(new Date())} value={when} onChange={(e) => setWhen(e.target.value)} />
            </FormField>
            <FormField id="deliveredDose" label="Delivered dose (Gy)" required>
              <Input id="deliveredDose" type="number" step="0.01" min={0} value={dose} onChange={(e) => setDose(e.target.value)} />
            </FormField>
          </div>
          {differs && Number(dose) > 0 && (
            <FormField id="doseReason" label={`Reason the dose differs from the planned ${planned || '—'} Gy`} required>
              <Textarea id="doseReason" className="min-h-[60px]" value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          )}
          <FormField id="deliveredMachine" label="Treatment machine">
            <Input id="deliveredMachine" value={machine} onChange={(e) => setMachine(e.target.value)} />
          </FormField>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 accent-primary" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
            Patient, site and setup were verified before delivery
          </label>
          <FormError error={deliver.error} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={deliver.isPending}>Back</Button>
          <Button
            disabled={!ready || deliver.isPending}
            onClick={() => deliver.mutate({
              id: fraction.id,
              data: {
                actualDate: fromLocalInput(when), deliveredDoseGy: Number(dose), treatmentMachine: machine.trim() || undefined,
                doseVarianceReason: differs ? reason.trim() : undefined, verificationCompleted: verified,
              },
            }, { onSuccess: onClose })}
          >
            {deliver.isPending ? 'Saving...' : 'Record Delivery'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Marks a fraction missed and decides where its dose is made up. */
export function MissFractionDialog({ fraction, onClose }: { fraction: RadiationFraction | null; onClose: () => void }) {
  const miss = useMissFraction();
  const { reset } = miss;
  const [makeUp, setMakeUp] = useState<'append' | 'date' | 'none'>('append');
  const [date, setDate] = useState('');
  useEffect(() => { if (fraction) { reset(); setMakeUp('append'); setDate(''); } }, [fraction, reset]);

  return (
    <ReasonDialog
      open={!!fraction} onClose={onClose}
      title={fraction ? `Fraction ${fraction.fraction_number} missed` : ''}
      description={fraction ? plannedOn(fraction) : undefined}
      confirmLabel="Mark Missed" placeholder="e.g. Machine down, patient unwell"
      busy={miss.isPending} error={miss.error} canConfirm={makeUp !== 'date' || !!date}
      onConfirm={(reason) => {
        if (fraction) miss.mutate({ id: fraction.id, reason, makeUp, ...(makeUp === 'date' ? { date } : {}) }, { onSuccess: onClose });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="makeUp">Make-up fraction</Label>
        <Select value={makeUp} onValueChange={(v) => setMakeUp(v as typeof makeUp)}>
          <SelectTrigger id="makeUp"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="append">Add it after the last fraction</SelectItem>
            <SelectItem value="date">Give it on a chosen date</SelectItem>
            <SelectItem value="none">Do not make it up</SelectItem>
          </SelectContent>
        </Select>
        {makeUp === 'date' && (
          <Input type="date" aria-label="Make-up date" min={fraction?.planned_date?.slice(0, 10)} value={date} onChange={(e) => setDate(e.target.value)} />
        )}
        {makeUp === 'none' && <p className="text-xs text-muted-foreground">The course will fall short of the prescribed dose, and completing it will need a reason.</p>}
      </div>
    </ReasonDialog>
  );
}

/** Moves one fraction to another day; the others stay where they are. */
export function MoveFractionDialog({ fraction, onClose }: { fraction: RadiationFraction | null; onClose: () => void }) {
  const update = useUpdateRadiationFraction();
  const { reset } = update;
  const [date, setDate] = useState('');
  useEffect(() => { if (fraction) { reset(); setDate(fraction.planned_date?.slice(0, 10) ?? ''); } }, [fraction, reset]);

  return (
    <ReasonDialog
      open={!!fraction} onClose={onClose}
      title={fraction ? `Move fraction ${fraction.fraction_number}` : ''}
      description={fraction ? `${plannedOn(fraction)} The other fractions keep their dates.` : undefined}
      confirmLabel="Move Fraction" busy={update.isPending} error={update.error}
      canConfirm={!!date && date !== fraction?.planned_date?.slice(0, 10)}
      onConfirm={(interruptionReason) => {
        if (fraction) update.mutate({ id: fraction.id, data: { plannedDate: date, interruptionReason } }, { onSuccess: onClose });
      }}
    >
      <FormField id="moveDate" label="New date" required>
        <Input id="moveDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </FormField>
    </ReasonDialog>
  );
}
