'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { CalendarDays, Gavel, Lock, Save, Stethoscope, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { PageHeader } from '@/components/ui/page-header';
import { Breadcrumb } from '@/components/layout/breadcrumb';
import { FIELD_CONTROL, FormActions, FormField, FormSection } from '@/components/forms/form-layout';
import { DiagnosisContextCard, PatientContextCard, patientFromRecord } from '@/plugins/oncology/components/FormContextCards';
import { AttendeeEditor, attendeePayload, emptyAttendee } from '@/plugins/oncology/components/AttendeeEditor';
import { ReasonDialog } from '@/plugins/oncology/components/ReasonDialog';
import { FormError, LoadingState } from '@/plugins/oncology/components/shared';
import { StatusHistory } from '@/plugins/oncology/components/StatusHistory';
import type { TumorBoardAttendee } from '@/plugins/oncology/types';
import { useTumorBoardCase, useReopenTumorBoardCase, useUpdateTumorBoardCase } from '@/plugins/oncology/hooks/use-oncology';

export default function EditTumorBoardPage() {
  const params = useParams() as { locale: string; id: string };
  const router = useRouter();
  const back = () => router.push(`/${params.locale}/oncology/tumor-board`);

  const { data: boardCase, isLoading } = useTumorBoardCase(params.id);
  const updateCase = useUpdateTumorBoardCase();
  const reopen = useReopenTumorBoardCase();
  const [reopening, setReopening] = useState(false);

  const [meetingDate, setMeetingDate] = useState('');
  const [status, setStatus] = useState('scheduled');
  const [treatmentIntent, setTreatmentIntent] = useState('');
  const [reviewOutcome, setReviewOutcome] = useState('');
  const [clinicalSummary, setClinicalSummary] = useState('');
  const [imagingFindings, setImagingFindings] = useState('');
  const [pathologyReport, setPathologyReport] = useState('');
  const [molecularProfile, setMolecularProfile] = useState('');
  const [mdtRecommendation, setMdtRecommendation] = useState('');
  const [attendees, setAttendees] = useState<TumorBoardAttendee[]>([emptyAttendee()]);

  useEffect(() => {
    if (boardCase) {
      setMeetingDate(boardCase.meeting_date?.substring(0, 10) ?? '');
      setStatus(boardCase.status ?? 'scheduled');
      setTreatmentIntent(boardCase.treatment_intent ?? '');
      setReviewOutcome(boardCase.review_outcome ?? '');
      setClinicalSummary(boardCase.clinical_summary ?? '');
      setImagingFindings(boardCase.imaging_findings ?? '');
      setPathologyReport(boardCase.pathology_report ?? '');
      setMolecularProfile(boardCase.molecular_profile ?? '');
      setMdtRecommendation(boardCase.mdt_recommendation ?? '');
      const existing = boardCase.attendees ?? [];
      setAttendees(existing.length > 0
        ? existing.map((a) => ({ staffId: a.staffId ?? '', role: a.role ?? '', specialty: a.specialty ?? '' }))
        : [emptyAttendee()]);
    }
  }, [boardCase]);

  const locked = boardCase?.status === 'completed';
  /** What a completed case must record. */
  const missingDecision = [!treatmentIntent && 'treatment intent', !reviewOutcome && 'outcome', !mdtRecommendation.trim() && 'recommendation'].filter(Boolean);
  const isValid = meetingDate && (status !== 'completed' || !missingDecision.length);

  const handleSubmit = () => {
    if (!isValid) return;
    updateCase.mutate(
      {
        id: params.id,
        data: {
          meetingDate, status,
          // Emptied fields go as null so they are cleared
          treatmentIntent: treatmentIntent || null,
          reviewOutcome: reviewOutcome || null,
          clinicalSummary: clinicalSummary || null,
          imagingFindings: imagingFindings || null,
          pathologyReport: pathologyReport || null,
          molecularProfile: molecularProfile || null,
          mdtRecommendation: mdtRecommendation || null,
          attendees: attendeePayload(attendees),
        },
      },
      { onSuccess: back },
    );
  };

  const subtitle = [boardCase?.cancer_type, boardCase?.primary_site].filter(Boolean).join(' · ') || undefined;
  const header = (
    <PageHeader
      title="Edit Tumor Board Case"
      subtitle={subtitle}
      icon={Users}
      breadcrumb={
        <Breadcrumb items={[{ href: `/${params.locale}/oncology/tumor-board`, label: 'Tumor Board' }, { label: 'Edit' }]} />
      }
    />
  );

  if (isLoading) {
    return (
      <div className="space-y-6 page-transition">
        {header}
        <LoadingState />
      </div>
    );
  }

  return (
    <div className="space-y-6 page-transition">
      {header}

      {boardCase && (
        <div className="grid gap-4 md:grid-cols-2">
          <PatientContextCard patient={patientFromRecord(boardCase)} />
          <DiagnosisContextCard
            diagnosis={{
              cancerType: boardCase.cancer_type,
              primarySite: boardCase.primary_site,
              primarySiteCode: boardCase.primary_site_code,
              laterality: boardCase.laterality,
              diagnosisDate: boardCase.diagnosis_date,
              metastaticStatus: boardCase.metastatic_status,
              clinicalStatus: boardCase.clinical_status,
              icdCode: boardCase.icd_code,
              grade: boardCase.diagnosis_grade,
              histology: boardCase.diagnosis_histology,
            }}
          />
        </div>
      )}

      {locked && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/40 px-4 py-3 text-sm">
          <span className="flex items-center gap-2"><Lock className="h-4 w-4 text-muted-foreground" />This case is completed and locked. Reopen it to make changes.</span>
          <Button variant="outline" size="sm" onClick={() => setReopening(true)}>Reopen Case</Button>
        </div>
      )}
      <ReasonDialog
        open={reopening} onClose={() => setReopening(false)} title="Reopen this case" confirmLabel="Reopen Case"
        description="The case returns to In Review. Its decision stays on record until it is completed again."
        placeholder="e.g. New imaging changes the recommendation" busy={reopen.isPending} error={reopen.error}
        onConfirm={(reason) => reopen.mutate({ id: params.id, reason }, { onSuccess: () => setReopening(false) })}
      />
      <StatusHistory changes={boardCase?.status_history} />

      {/* A disabled fieldset makes every control inside read-only */}
      <fieldset disabled={locked} className="space-y-6">
        <FormSection icon={CalendarDays} title="Meeting Details" description="When the board meets and where the case stands">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FormField id="meetingDate" label="Meeting Date" required>
              <Input id="meetingDate" type="date" className={FIELD_CONTROL} value={meetingDate} onChange={(e) => setMeetingDate(e.target.value)} />
            </FormField>
            <FormField id="status" label="Status">
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger id="status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="scheduled">Scheduled</SelectItem>
                  <SelectItem value="in_review">In Review</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="deferred">Deferred</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
        </FormSection>

        <AttendeeEditor rows={attendees} onChange={setAttendees} />

        <FormSection icon={Stethoscope} title="Clinical Information" description="Summary, imaging, pathology and molecular findings for the board">
          <FormField id="clinicalSummary" label="Clinical Summary">
            <Textarea id="clinicalSummary" className="min-h-[80px]" value={clinicalSummary} onChange={(e) => setClinicalSummary(e.target.value)} />
          </FormField>
          <FormField id="imagingFindings" label="Imaging Findings">
            <Textarea id="imagingFindings" className="min-h-[60px]" value={imagingFindings} onChange={(e) => setImagingFindings(e.target.value)} />
          </FormField>
          <FormField id="pathologyReport" label="Pathology Report">
            <Textarea id="pathologyReport" className="min-h-[60px]" value={pathologyReport} onChange={(e) => setPathologyReport(e.target.value)} />
          </FormField>
          <FormField id="molecularProfile" label="Molecular / Genomic Profile">
            <Textarea id="molecularProfile" className="min-h-[60px]" value={molecularProfile} onChange={(e) => setMolecularProfile(e.target.value)} />
          </FormField>
        </FormSection>

        <FormSection icon={Gavel} title="MDT Decision" description="The board's treatment intent, outcome and recommendation">
          {status === 'completed' && missingDecision.length > 0 && (
            <p role="alert" className="text-sm text-destructive">Record the {missingDecision.join(', ')} to complete the case.</p>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FormField id="treatmentIntent" label="Treatment Intent">
              <Select value={treatmentIntent || '__none'} onValueChange={(v) => setTreatmentIntent(v === '__none' ? '' : v)}>
                <SelectTrigger id="treatmentIntent"><SelectValue placeholder="Select..." /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">— Not decided —</SelectItem>
                  <SelectItem value="curative">Curative</SelectItem>
                  <SelectItem value="adjuvant">Adjuvant</SelectItem>
                  <SelectItem value="neoadjuvant">Neoadjuvant</SelectItem>
                  <SelectItem value="palliative">Palliative</SelectItem>
                  <SelectItem value="surveillance">Surveillance</SelectItem>
                  <SelectItem value="supportive">Supportive</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField id="reviewOutcome" label="Review Outcome">
              <Select value={reviewOutcome || '__none'} onValueChange={(v) => setReviewOutcome(v === '__none' ? '' : v)}>
                <SelectTrigger id="reviewOutcome"><SelectValue placeholder="Select..." /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">— Pending —</SelectItem>
                  <SelectItem value="approved">Approved</SelectItem>
                  <SelectItem value="deferred_for_more_info">Deferred — Needs more info</SelectItem>
                  <SelectItem value="second_opinion">Second opinion required</SelectItem>
                  <SelectItem value="clinical_trial">Clinical trial referral</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <FormField id="mdtRecommendation" label="MDT Recommendation">
            <Textarea id="mdtRecommendation" className="min-h-[80px]" value={mdtRecommendation} onChange={(e) => setMdtRecommendation(e.target.value)} />
          </FormField>
        </FormSection>

        <FormError error={updateCase.error} fallback="The case could not be saved. Try again." />
        {!locked && (
        <FormActions onCancel={back} busy={updateCase.isPending}>
          <Button onClick={handleSubmit} disabled={!isValid || updateCase.isPending} className="gap-2">
            <Save className="h-4 w-4" />
            {updateCase.isPending ? 'Saving...' : 'Save Changes'}
          </Button>
        </FormActions>
        )}
      </fieldset>
    </div>
  );
}
