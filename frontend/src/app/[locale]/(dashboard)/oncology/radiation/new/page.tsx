'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { CalendarDays, Gauge, Radiation, Save, Target } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { PageHeader } from '@/components/ui/page-header';
import { Breadcrumb } from '@/components/layout/breadcrumb';
import { FIELD_CONTROL, FormActions, FormField, FormSection } from '@/components/forms/form-layout';
import {
  DiagnosisContextCard,
  DiagnosisPickerCard,
  PatientContextCard,
  PatientPickerCard,
  diagnosisFromCancerDiagnosis,
  patientFromSearch,
} from '@/plugins/oncology/components/FormContextCards';
import {
  useCancerDiagnoses,
  useCreateRadiationPrescription,
  usePrimarySites,
} from '@/plugins/oncology/hooks/use-oncology';
import { FractionPreview, FractionScheduleFields } from '@/plugins/oncology/components/FractionScheduleFields';
import { FormError } from '@/plugins/oncology/components/shared';
import {
  DEFAULT_PATTERN, TECHNIQUES_BY_MODALITY, doseMismatch, parsePattern, techniqueFits, type SchedulePattern,
} from '@/plugins/oncology/lib/fraction-schedule';
import type { CancerDiagnosis, OncologyPrimarySite } from '@/plugins/oncology/types';

const MODALITIES = ['PHOTON', 'ELECTRON', 'PROTON', 'BRACHY'];

/** A patient as `PatientSearchSelect` returns it; only the id is read here. */
type SearchPatient = { id: string } & Record<string, unknown>;

export default function NewRadiationPrescriptionPage() {
  const params = useParams() as { locale: string };
  const router = useRouter();
  const back = () => router.push(`/${params.locale}/oncology/radiation`);

  const [selectedPatient, setSelectedPatient] = useState<SearchPatient | null>(null);
  const [cancerProfileId, setCancerProfileId] = useState('');

  const [treatmentIntent, setTreatmentIntent] = useState('');
  const [treatmentSiteId, setTreatmentSiteId] = useState('');
  const [laterality, setLaterality] = useState('');
  const [modality, setModality] = useState('');
  const [technique, setTechnique] = useState('');
  const [totalDoseGy, setTotalDoseGy] = useState('');
  const [dosePerFractionGy, setDosePerFractionGy] = useState('');
  const [plannedFractions, setPlannedFractions] = useState('');
  const [concurrentChemo, setConcurrentChemo] = useState(false);
  const [plannedStartDate, setPlannedStartDate] = useState('');
  const [pattern, setPattern] = useState<SchedulePattern>(DEFAULT_PATTERN);
  const [prescriptionNotes, setPrescriptionNotes] = useState('');

  const { data: diagnosesData, isLoading: diagnosesLoading } = useCancerDiagnoses(
    selectedPatient ? { patientId: selectedPatient.id, clinicalStatus: 'active' } : undefined,
  );
  const diagnoses: CancerDiagnosis[] = diagnosesData?.data ?? [];
  const selectedDiagnosis = diagnoses.find((d) => d.id === cancerProfileId);

  // Auto-select when patient has exactly one active diagnosis
  useEffect(() => {
    if (!diagnosesLoading && diagnoses.length === 1 && !cancerProfileId) {
      setCancerProfileId(diagnoses[0].id);
    }
  }, [diagnosesLoading, diagnoses.length, cancerProfileId]);

  const { data: sitesData } = usePrimarySites({ active: 'true' });
  const sites: OncologyPrimarySite[] = sitesData?.data ?? [];
  const site = sites.find((x) => x.id === treatmentSiteId);

  // Start from the diagnosed site and side; both can be changed (nodes, metastases)
  const diagnosisSiteId = sites.find((x) => x.icdo_site_code === selectedDiagnosis?.primary_site_code)?.id;
  const diagnosisSide = selectedDiagnosis?.laterality?.toUpperCase();
  useEffect(() => {
    if (!cancerProfileId) return;
    setTreatmentSiteId(diagnosisSiteId ?? '');
    setLaterality(['LEFT', 'RIGHT', 'BILATERAL', 'MIDLINE'].includes(diagnosisSide ?? '') ? diagnosisSide! : '');
  }, [cancerProfileId, diagnosisSiteId, diagnosisSide]);

  const techniques = TECHNIQUES_BY_MODALITY[modality] ?? [];
  const changeModality = (m: string) => {
    setModality(m);
    if (technique && !techniqueFits(m, technique)) setTechnique('');
  };

  const total = Number(totalDoseGy);
  const perFraction = Number(dosePerFractionGy);
  const fractions = Number(plannedFractions);
  const mismatch = total > 0 && perFraction > 0 && fractions > 0 ? doseMismatch(total, perFraction, fractions) : undefined;

  const createPrescription = useCreateRadiationPrescription();
  const missing = [
    !cancerProfileId && 'cancer diagnosis', !treatmentIntent && 'intent', !treatmentSiteId && 'treatment site',
    site?.laterality_applicable && !laterality && 'laterality', !modality && 'modality', !(total > 0) && 'total dose',
    !(perFraction > 0) && 'dose per fraction', !(Number.isInteger(fractions) && fractions >= 1 && fractions <= 100) && 'number of fractions (1 to 100)',
    !plannedStartDate && 'start date', parsePattern(pattern).errors.length > 0 && 'treatment days',
  ].filter(Boolean);
  const isValid = !!selectedPatient && !missing.length && !mismatch;

  const handleSelectPatient = (p: SearchPatient) => { setSelectedPatient(p); setCancerProfileId(''); };
  const handleClearPatient = () => { setSelectedPatient(null); setCancerProfileId(''); };

  const calcFractions = () => {
    const total = parseFloat(totalDoseGy);
    const perFx = parseFloat(dosePerFractionGy);
    if (total > 0 && perFx > 0) setPlannedFractions(String(Math.round(total / perFx)));
  };

  const handleSubmit = () => {
    if (!isValid) return;
    createPrescription.mutate({
      patientId: selectedPatient.id,
      cancerProfileId,
      treatmentIntent,
      treatmentSiteId,
      laterality: site?.laterality_applicable ? laterality : undefined,
      modality,
      technique: technique || undefined,
      totalDoseGy: total,
      dosePerFractionGy: perFraction,
      plannedFractions: fractions,
      concurrentChemo,
      plannedStartDate,
      schedulePattern: pattern,
      prescriptionNotes: prescriptionNotes || undefined,
    }, { onSuccess: (rx) => router.push(`/${params.locale}/oncology/radiation/${rx.id}`) });
  };

  return (
    <div className="space-y-6 page-transition">
      <PageHeader
        title="New Radiation Prescription"
        subtitle="Saved as a draft; a second clinician must approve it"
        icon={Radiation}
        breadcrumb={
          <Breadcrumb items={[{ href: `/${params.locale}/oncology/radiation`, label: 'Radiation Oncology' }, { label: 'New' }]} />
        }
      />

      <div className="space-y-6">
        {!selectedPatient ? (
          <PatientPickerCard onSelect={handleSelectPatient} onClear={handleClearPatient} />
        ) : (
          <PatientContextCard patient={patientFromSearch(selectedPatient)} onChange={handleClearPatient} />
        )}

        {selectedPatient && !cancerProfileId && (
          <DiagnosisPickerCard
            diagnoses={diagnoses}
            loading={diagnosesLoading}
            onPick={setCancerProfileId}
            onAddNew={() => router.push(`/${params.locale}/oncology/registry/new`)}
          />
        )}

        {selectedDiagnosis && (
          <DiagnosisContextCard
            diagnosis={diagnosisFromCancerDiagnosis(selectedDiagnosis)}
            onChange={diagnoses.length > 1 ? () => setCancerProfileId('') : undefined}
          />
        )}

        {selectedPatient && cancerProfileId && (
          <>
            <FormSection icon={Target} title="Intent & Site" description="Why the course is given, and what is treated">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <FormField id="treatmentIntent" label="Intent" required>
                  <Select value={treatmentIntent || '__none'} onValueChange={(v) => setTreatmentIntent(v === '__none' ? '' : v)}>
                    <SelectTrigger id="treatmentIntent"><SelectValue placeholder="Select..." /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none">— Select —</SelectItem>
                      <SelectItem value="CURATIVE">Curative</SelectItem>
                      <SelectItem value="ADJUVANT">Adjuvant</SelectItem>
                      <SelectItem value="NEOADJUVANT">Neoadjuvant</SelectItem>
                      <SelectItem value="PALLIATIVE">Palliative</SelectItem>
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField id="treatmentSite" label="Treatment Site" required>
                  <Select value={treatmentSiteId || '__none'} onValueChange={(v) => setTreatmentSiteId(v === '__none' ? '' : v)}>
                    <SelectTrigger id="treatmentSite"><SelectValue placeholder="Select site..." /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none">— Select —</SelectItem>
                      {sites.map((x) => <SelectItem key={x.id} value={x.id}>{x.icdo_site_name} ({x.icdo_site_code})</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>
                {site?.laterality_applicable && (
                  <FormField id="laterality" label="Laterality" required>
                    <Select value={laterality || '__none'} onValueChange={(v) => setLaterality(v === '__none' ? '' : v)}>
                      <SelectTrigger id="laterality"><SelectValue placeholder="Select..." /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">— Select —</SelectItem>
                        <SelectItem value="LEFT">Left</SelectItem>
                        <SelectItem value="RIGHT">Right</SelectItem>
                        <SelectItem value="BILATERAL">Bilateral</SelectItem>
                        <SelectItem value="MIDLINE">Midline</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormField>
                )}
              </div>
            </FormSection>

            <FormSection icon={Radiation} title="Modality & Technique" description="Beam type and delivery technique">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FormField id="modality" label="Modality" required>
                  <Select value={modality || '__none'} onValueChange={(v) => changeModality(v === '__none' ? '' : v)}>
                    <SelectTrigger id="modality"><SelectValue placeholder="Select modality..." /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none">— Select —</SelectItem>
                      {MODALITIES.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField id="technique" label="Technique">
                  <Select value={technique || '__none'} disabled={!modality} onValueChange={(v) => setTechnique(v === '__none' ? '' : v)}>
                    <SelectTrigger id="technique"><SelectValue placeholder="Select technique..." /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none">— Select —</SelectItem>
                      {techniques.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>
              </div>
            </FormSection>

            <FormSection icon={Gauge} title="Dose Prescription" description="Total dose, dose per fraction and the resulting fraction count">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <FormField id="totalDoseGy" label="Total Dose (Gy)" required>
                  <Input
                    id="totalDoseGy"
                    type="number" step="0.01" placeholder="e.g. 60"
                    value={totalDoseGy}
                    onChange={(e) => setTotalDoseGy(e.target.value)}
                    onBlur={calcFractions}
                  />
                </FormField>
                <FormField id="dosePerFractionGy" label="Dose / Fraction (Gy)" required>
                  <Input
                    id="dosePerFractionGy"
                    type="number" step="0.01" placeholder="e.g. 2"
                    value={dosePerFractionGy}
                    onChange={(e) => setDosePerFractionGy(e.target.value)}
                    onBlur={calcFractions}
                  />
                </FormField>
                <FormField id="plannedFractions" label="Fractions" required>
                  <Input
                    id="plannedFractions"
                    type="number" min={1} max={100} placeholder="From total and dose per fraction"
                    value={plannedFractions}
                    onChange={(e) => setPlannedFractions(e.target.value)}
                  />
                </FormField>
              </div>
              {mismatch && <p role="alert" className="text-sm text-destructive">{mismatch}. Correct the dose or the number of fractions.</p>}
              <div className="flex items-center gap-2">
                <input
                  type="checkbox" id="concurrentChemo"
                  checked={concurrentChemo}
                  onChange={(e) => setConcurrentChemo(e.target.checked)}
                  className="rounded border-input accent-primary"
                />
                <Label htmlFor="concurrentChemo">Concurrent chemotherapy</Label>
              </div>
            </FormSection>

            <FormSection icon={CalendarDays} title="Schedule" description="Planned course dates and prescription notes">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FormField id="plannedStartDate" label="Planned Start Date" required>
                  <Input id="plannedStartDate" type="date" className={FIELD_CONTROL} value={plannedStartDate} onChange={(e) => setPlannedStartDate(e.target.value)} />
                </FormField>
              </div>
              <FractionScheduleFields value={pattern} onChange={setPattern} />
              <FractionPreview startDate={plannedStartDate} count={fractions} dosePerFraction={perFraction} pattern={pattern} />
              <FormField id="prescriptionNotes" label="Prescription Notes">
                <Textarea
                  id="prescriptionNotes"
                  className="min-h-[80px]"
                  placeholder="Clinical rationale, special instructions..."
                  value={prescriptionNotes}
                  onChange={(e) => setPrescriptionNotes(e.target.value)}
                />
              </FormField>
            </FormSection>

            {missing.length > 0 && <p className="text-xs text-muted-foreground">Still needed: {missing.join(', ')}.</p>}
            <FormError error={createPrescription.error} fallback="The prescription could not be saved. Try again." />
            <FormActions onCancel={back} busy={createPrescription.isPending}>
              <Button onClick={handleSubmit} disabled={!isValid || createPrescription.isPending} className="gap-2">
                <Save className="h-4 w-4" />
                {createPrescription.isPending ? 'Saving...' : 'Create Prescription'}
              </Button>
            </FormActions>
          </>
        )}
      </div>
    </div>
  );
}
