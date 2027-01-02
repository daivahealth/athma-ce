'use client';

import { Plus, Trash2, UsersRound } from 'lucide-react';
import { FormSection } from '@/components/forms/form-layout';
import { Button } from '@/components/ui/button';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import type { TumorBoardAttendee } from '@/plugins/oncology/types';
import { StaffSelect } from './StaffSelect';

const SPECIALTIES = [
  'Medical Oncology', 'Surgical Oncology', 'Radiation Oncology',
  'Pathology', 'Radiology', 'Palliative Care', 'Gynecologic Oncology',
  'Hematology', 'Neurosurgery', 'Plastic Surgery', 'Other',
];

const ROLES = [
  'Presenter', 'Chairperson', 'Surgeon', 'Medical Oncologist',
  'Radiation Oncologist', 'Pathologist', 'Radiologist',
  'Palliative Care Physician', 'Nurse Navigator', 'Other',
];

export const emptyAttendee = (): TumorBoardAttendee => ({ staffId: '', role: '', specialty: '' });

export const attendeePayload = (rows: TumorBoardAttendee[]) =>
  rows.filter((a) => a.staffId || a.role || a.specialty)
    .map((a) => ({ ...(a.staffId ? { staffId: a.staffId } : {}), role: a.role, specialty: a.specialty }));

/** Who sits on the board: person, role and specialty. */
export function AttendeeEditor({ rows, onChange }: { rows: TumorBoardAttendee[]; onChange: (rows: TumorBoardAttendee[]) => void }) {
  const update = (i: number, patch: Partial<TumorBoardAttendee>) => onChange(rows.map((a, idx) => (idx === i ? { ...a, ...patch } : a)));
  return (
    <FormSection
      icon={UsersRound}
      title="Attendees"
      description="Who sits on the board for this case: person, role and specialty"
      contentClassName="space-y-3"
      actions={
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([...rows, emptyAttendee()])}>
          <Plus className="h-4 w-4 mr-1" />Add
        </Button>
      }
    >
      {rows.map((attendee, i) => (
        <div key={i} className="flex gap-2 items-center">
          <div className="flex-1 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <StaffSelect value={attendee.staffId} onChange={(v) => update(i, { staffId: v })} ariaLabel={`Attendee ${i + 1}`} />
            <Select value={attendee.role || '__none'} onValueChange={(v) => update(i, { role: v === '__none' ? '' : v })}>
              <SelectTrigger className="h-9" aria-label={`Attendee ${i + 1} role`}><SelectValue placeholder="Role" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">— Role —</SelectItem>
                {ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={attendee.specialty || '__none'} onValueChange={(v) => update(i, { specialty: v === '__none' ? '' : v })}>
              <SelectTrigger className="h-9" aria-label={`Attendee ${i + 1} specialty`}><SelectValue placeholder="Specialty" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">— Specialty —</SelectItem>
                {SPECIALTIES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {rows.length > 1 && (
            <Button type="button" variant="ghost" size="sm" className="h-9 w-9 p-0 text-muted-foreground hover:text-destructive" onClick={() => onChange(rows.filter((_, idx) => idx !== i))} aria-label={`Remove attendee ${i + 1}`}>
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      ))}
    </FormSection>
  );
}
