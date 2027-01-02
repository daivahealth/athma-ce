'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { CalendarDays, Save, Target } from 'lucide-react';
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
import {
  StagingFields, emptyStaging, stagingFormFrom, stagingPayload, stagingReady,
} from '@/plugins/oncology/components/StagingFields';
import { FormError, LoadingState } from '@/plugins/oncology/components/shared';
import { useStaging, useUpdateStaging } from '@/plugins/oncology/hooks/use-oncology';

export default function EditStagingPage() {
  const params = useParams() as { locale: string; id: string };
  const router = useRouter();
  const back = () => router.push(`/${params.locale}/oncology/staging`);

  const { data: staging, isLoading } = useStaging(params.id);
  const updateStaging = useUpdateStaging();

  const [stagingForm, setStagingForm] = useState(emptyStaging);
  const [stagingDate, setStagingDate] = useState('');
  const [status, setStatus] = useState('active');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (staging) {
      setStagingForm(stagingFormFrom(staging));
      setStagingDate(staging.staging_date?.substring(0, 10) ?? '');
      setStatus(staging.status ?? 'active');
      setNotes(staging.notes ?? '');
    }
  }, [staging]);

  // A record can be marked superseded or entered in error without correcting its stage
  const closing = status !== 'active';
  const isValid = stagingDate && (closing || stagingReady(stagingForm, staging?.cancer_type));

  const handleSubmit = () => {
    if (!isValid) return;
    const stagingUnchanged = !!staging && JSON.stringify(stagingForm) === JSON.stringify(stagingFormFrom(staging));
    updateStaging.mutate(
      {
        id: params.id,
        data: { ...(closing && stagingUnchanged ? {} : stagingPayload(stagingForm)), stagingDate, status, notes: notes || null },
      },
      { onSuccess: back },
    );
  };

  const header = (
    <PageHeader
      title="Edit Tumor Staging"
      subtitle={staging ? `${staging.cancer_type ? `${staging.cancer_type} · ` : ''}${staging.primary_site ?? ''}` : undefined}
      icon={Target}
      breadcrumb={
        <Breadcrumb items={[{ href: `/${params.locale}/oncology/staging`, label: 'Tumor Staging' }, { label: 'Edit' }]} />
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

      {staging && (
        <div className="grid gap-4 md:grid-cols-2">
          <PatientContextCard patient={patientFromRecord(staging)} />
          <DiagnosisContextCard
            diagnosis={{
              cancerType: staging.cancer_type,
              primarySite: staging.primary_site,
              primarySiteCode: staging.primary_site_code,
              laterality: staging.laterality,
              diagnosisDate: staging.diagnosis_date,
              metastaticStatus: staging.metastatic_status,
              clinicalStatus: staging.clinical_status,
              icdCode: staging.icd_code,
              grade: staging.diagnosis_grade || staging.grade,
              histology: staging.diagnosis_histology || staging.histology,
            }}
          />
        </div>
      )}

      <FormSection icon={Target} title="Staging" description="Staging system, type and TNM categories">
        <StagingFields value={stagingForm} onChange={setStagingForm} cancerType={staging?.cancer_type} />
      </FormSection>

      <FormSection icon={CalendarDays} title="Date & Status" description="When the assessment was made and whether it is current">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField id="stagingDate" label="Staging Date" required>
            <Input id="stagingDate" type="date" className={FIELD_CONTROL} value={stagingDate} onChange={(e) => setStagingDate(e.target.value)} />
          </FormField>
          <FormField id="status" label="Status">
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger id="status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="superseded">Superseded</SelectItem>
                <SelectItem value="entered_in_error">Entered in Error</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
        </div>
        <FormField id="notes" label="Notes">
          <Textarea id="notes" className="min-h-[80px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </FormField>
      </FormSection>

      <FormError error={updateStaging.error} fallback="The staging could not be saved. Try again." />
      <FormActions onCancel={back} busy={updateStaging.isPending}>
        <Button onClick={handleSubmit} disabled={!isValid || updateStaging.isPending} className="gap-2">
          <Save className="h-4 w-4" />
          {updateStaging.isPending ? 'Saving...' : 'Save Changes'}
        </Button>
      </FormActions>
    </div>
  );
}
