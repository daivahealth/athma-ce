'use client';

import { AlertTriangle } from 'lucide-react';
import { ToneBadge } from '@/components/ui/tone-badge';
import { getApiErrorMessage } from '@/lib/api/errors';
import { oncologyStatusTone } from '@/plugins/oncology/lib/oncology-tone';
import type { OncologyPatientDisplay } from '@/plugins/oncology/types';

export function StatusBadge({ status }: { status: string }) {
  return (
    <ToneBadge tone={oncologyStatusTone(status)} withDot className="capitalize">
      {status.toLowerCase().replace(/_/g, ' ')}
    </ToneBadge>
  );
}

export function LoadingState() {
  return (
    <div className="flex items-center justify-center h-40">
      <p className="text-muted-foreground">Loading...</p>
    </div>
  );
}

/** Why a save was refused, in the server's words. Renders nothing without an error. */
export function FormError({ error, fallback = 'This could not be saved. Try again.' }: { error?: unknown; fallback?: string }) {
  if (!error) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{getApiErrorMessage(error, fallback)}</span>
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex items-center justify-center h-40 border rounded-lg bg-muted/20">
      <p className="text-muted-foreground">{message}</p>
    </div>
  );
}

/** Patient name over MRN · sex · age, for list rows. The MRN keeps its own format (no "MRN:" label). */
export function PatientCell({ patientDisplay }: { patientDisplay?: OncologyPatientDisplay | null }) {
  if (!patientDisplay) return <span className="text-muted-foreground text-xs">—</span>;
  const meta = [
    patientDisplay.gender ? patientDisplay.gender.charAt(0).toUpperCase() + patientDisplay.gender.slice(1) : null,
    patientDisplay.age != null ? `${patientDisplay.age}y` : null,
  ].filter(Boolean).join(' · ');
  return (
    <div className="min-w-0">
      <div className="font-medium">{patientDisplay.displayName}</div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        {patientDisplay.mrn && <span className="font-mono whitespace-nowrap">{patientDisplay.mrn}</span>}
        {meta && <span className="whitespace-nowrap">{meta}</span>}
      </div>
    </div>
  );
}
