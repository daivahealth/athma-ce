'use client';

import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { oncologyService } from '../services/oncology-service';

/** Option lists (protocol / care plan pickers) ask for the server's max page so no option is cut off. */
export const PICKER_LIMIT = 500;

/** Server paging for list endpoints (1-based page). */
type Paging = { page?: number; limit?: number };

/**
 * Paged list screens keep the previous page on screen while the next one
 * loads. Only applied when a page is requested, so patient-scoped lookups
 * never briefly show another patient's rows.
 */
const keepPageWhilePaging = (params?: Paging) => (params?.page ? keepPreviousData : undefined);

const oncologyKeys = {
  all: ['oncology'] as const,
  diagnoses: () => [...oncologyKeys.all, 'diagnoses'] as const,
  diagnosisList: (params?: Record<string, unknown>) => [...oncologyKeys.diagnoses(), 'list', params] as const,
  diagnosisDetail: (id: string) => [...oncologyKeys.diagnoses(), 'detail', id] as const,
  registry: () => [...oncologyKeys.all, 'registry'] as const,
  registryList: (params?: Record<string, unknown>) => [...oncologyKeys.registry(), 'list', params] as const,
  registryCandidates: (params?: Record<string, unknown>) => [...oncologyKeys.registry(), 'candidates', params] as const,
  registrySummary: (patientId: string) => [...oncologyKeys.registry(), 'summary', patientId] as const,
  registryLabs: (patientId: string) => [...oncologyKeys.registry(), 'labs', patientId] as const,
  registryLabHistory: (patientId: string) => [...oncologyKeys.registry(), 'labs', patientId, 'history'] as const,
  staging: () => [...oncologyKeys.all, 'staging'] as const,
  stagingList: (params?: Record<string, unknown>) => [...oncologyKeys.staging(), 'list', params] as const,
  stagingDetail: (id: string) => [...oncologyKeys.staging(), 'detail', id] as const,
  tumorBoard: () => [...oncologyKeys.all, 'tumorBoard'] as const,
  tumorBoardList: (params?: Record<string, unknown>) => [...oncologyKeys.tumorBoard(), 'list', params] as const,
  carePlans: () => [...oncologyKeys.all, 'carePlans'] as const,
  carePlanList: (params?: Record<string, unknown>) => [...oncologyKeys.carePlans(), 'list', params] as const,
  carePlanDetail: (id: string) => [...oncologyKeys.carePlans(), 'detail', id] as const,
  protocols: () => [...oncologyKeys.all, 'protocols'] as const,
  protocolList: (params?: Record<string, unknown>) => [...oncologyKeys.protocols(), 'list', params] as const,
  protocolDetail: (id: string) => [...oncologyKeys.protocols(), 'detail', id] as const,
  orders: () => [...oncologyKeys.all, 'orders'] as const,
  orderList: (params?: Record<string, unknown>) => [...oncologyKeys.orders(), 'list', params] as const,
  orderDetail: (id: string) => [...oncologyKeys.orders(), 'detail', id] as const,
  treatmentPlans: () => [...oncologyKeys.all, 'treatmentPlans'] as const,
  treatmentPlanList: (params?: Record<string, unknown>) => [...oncologyKeys.treatmentPlans(), 'list', params] as const,
  treatmentPlanDetail: (id: string) => [...oncologyKeys.treatmentPlans(), 'detail', id] as const,
  treatmentDays: (params?: Record<string, unknown>) => [...oncologyKeys.treatmentPlans(), 'days', params] as const,
  catalogs: () => [...oncologyKeys.all, 'catalogs'] as const,
  cancerTypes: () => [...oncologyKeys.catalogs(), 'cancerTypes'] as const,
  cancerTypeList: (params?: Record<string, unknown>) => [...oncologyKeys.cancerTypes(), 'list', params] as const,
  primarySites: () => [...oncologyKeys.catalogs(), 'primarySites'] as const,
  primarySiteList: (params?: Record<string, unknown>) => [...oncologyKeys.primarySites(), 'list', params] as const,
  siteMappings: () => [...oncologyKeys.catalogs(), 'siteMappings'] as const,
  siteMappingList: (params?: Record<string, unknown>) => [...oncologyKeys.siteMappings(), 'list', params] as const,
  histologies: () => [...oncologyKeys.catalogs(), 'histologies'] as const,
  histologyList: (params?: Record<string, unknown>) => [...oncologyKeys.histologies(), 'list', params] as const,
  timeline: (patientId: string) => [...oncologyKeys.all, 'timeline', patientId] as const,
  dashboard: (date: string) => [...oncologyKeys.all, 'dashboard', date] as const,
  population: (months: number) => [...oncologyKeys.all, 'dashboard', 'population', months] as const,
};

// Dashboard
export function useOncologyDashboard(date: string) {
  return useQuery({
    queryKey: oncologyKeys.dashboard(date),
    queryFn: () => oncologyService.getDashboard(date),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(date),
    refetchInterval: 60_000,
  });
}

export function useOncologyPopulationHealth(months: number, enabled = true) {
  return useQuery({
    queryKey: oncologyKeys.population(months),
    queryFn: () => oncologyService.getPopulationHealth(months),
    enabled,
    staleTime: 5 * 60_000,
  });
}

// Cancer Diagnosis
export function useCancerDiagnoses(params?: { patientId?: string; clinicalStatus?: string; cancerType?: string }) {
  return useQuery({
    queryKey: oncologyKeys.diagnosisList(params),
    queryFn: () => oncologyService.listDiagnoses(params),
  });
}

export function useCancerDiagnosis(id: string) {
  return useQuery({
    queryKey: oncologyKeys.diagnosisDetail(id),
    queryFn: () => oncologyService.getDiagnosis(id),
    enabled: !!id,
  });
}

export function useCreateCancerDiagnosis() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createDiagnosis,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.diagnoses() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.registry() });
    },
  });
}

export function useUpdateCancerDiagnosis() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      oncologyService.updateDiagnosis(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.diagnoses() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.registry() });
    },
  });
}

// Registry candidate queue
export function useRegistryCandidates(
  params?: { days?: number; search?: string; strength?: string; patientId?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: oncologyKeys.registryCandidates(params),
    queryFn: () => oncologyService.listRegistryCandidates(params),
    enabled,
  });
}

export function useDismissRegistryCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ patientId, ...body }: Parameters<typeof oncologyService.dismissRegistryCandidate>[1] & { patientId: string }) =>
      oncologyService.dismissRegistryCandidate(patientId, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.registry() });
    },
  });
}

// Oncology Registry
export function useOncologyRegistry(params?: { cancerType?: string; clinicalStatus?: string; search?: string } & Paging) {
  return useQuery({
    queryKey: oncologyKeys.registryList(params),
    queryFn: () => oncologyService.listRegistry(params),
    placeholderData: keepPageWhilePaging(params),
  });
}

export function usePatientCancerSummary(patientId: string) {
  return useQuery({
    queryKey: oncologyKeys.registrySummary(patientId),
    queryFn: () => oncologyService.getRegistrySummary(patientId),
    enabled: !!patientId,
  });
}

export function usePatientOncologyLabs(patientId: string) {
  return useQuery({
    queryKey: oncologyKeys.registryLabs(patientId),
    queryFn: () => oncologyService.getRelevantLabs(patientId),
    enabled: !!patientId,
  });
}

export function usePatientOncologyLabHistory(patientId: string) {
  return useQuery({
    queryKey: oncologyKeys.registryLabHistory(patientId),
    queryFn: () => oncologyService.getLabHistory(patientId),
    enabled: !!patientId,
  });
}

// Tumor Staging
export function useStagings(params?: { patientId?: string; cancerDiagnosisId?: string; stagingType?: string; search?: string } & Paging) {
  return useQuery({
    queryKey: oncologyKeys.stagingList(params),
    queryFn: () => oncologyService.listStagings(params),
    placeholderData: keepPageWhilePaging(params),
  });
}

export function useStaging(id: string) {
  return useQuery({
    queryKey: oncologyKeys.stagingDetail(id),
    queryFn: () => oncologyService.getStaging(id),
    enabled: !!id,
  });
}

export function useCreateStaging() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createStaging,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.staging() });
    },
  });
}

export function useUpdateStaging() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      oncologyService.updateStaging(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.staging() });
    },
  });
}

// Tumor Board
export function useTumorBoardCases(params?: { status?: string; date?: string; patientId?: string; search?: string } & Paging) {
  return useQuery({
    queryKey: oncologyKeys.tumorBoardList(params),
    queryFn: () => oncologyService.listTumorBoardCases(params),
    placeholderData: keepPageWhilePaging(params),
  });
}

export function useTumorBoardCase(id: string) {
  return useQuery({
    queryKey: [...oncologyKeys.tumorBoard(), 'detail', id] as const,
    queryFn: () => oncologyService.getTumorBoardCase(id),
    enabled: !!id,
  });
}

export function useCreateTumorBoardCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createTumorBoardCase,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.tumorBoard() });
    },
  });
}

export function useUpdateTumorBoardCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      oncologyService.updateTumorBoardCase(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.tumorBoard() });
    },
  });
}

export function useReopenTumorBoardCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => oncologyService.reopenTumorBoardCase(id, reason),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: oncologyKeys.tumorBoard() }); },
  });
}

// Oncology Care Plans
export function useOncologyCarePlans(params?: { patientId?: string; status?: string; treatmentIntent?: string; cancerDiagnosisId?: string; search?: string } & Paging) {
  return useQuery({
    queryKey: oncologyKeys.carePlanList(params),
    queryFn: () => oncologyService.listCarePlans(params),
    placeholderData: keepPageWhilePaging(params),
  });
}

export function useOncologyCarePlan(id: string) {
  return useQuery({
    queryKey: oncologyKeys.carePlanDetail(id),
    queryFn: () => oncologyService.getCarePlan(id),
    enabled: !!id,
  });
}

export function useCreateOncologyCarePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createCarePlan,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.carePlans() });
    },
  });
}

export function useUpdateOncologyCarePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      oncologyService.updateCarePlan(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.carePlans() });
    },
  });
}

export function useApproveOncologyCarePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => oncologyService.approveCarePlan(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.carePlans() });
    },
  });
}

// Chemo Protocols
export function useProtocols(params?: { cancerType?: string; search?: string; includeInactive?: boolean } & Paging) {
  return useQuery({
    queryKey: oncologyKeys.protocolList(params),
    queryFn: () => oncologyService.listProtocols(params),
    placeholderData: keepPageWhilePaging(params),
  });
}

export function useProtocol(id: string) {
  return useQuery({
    queryKey: oncologyKeys.protocolDetail(id),
    queryFn: () => oncologyService.getProtocol(id),
    enabled: !!id,
  });
}

export function useCreateProtocol() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createProtocol,
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: oncologyKeys.protocols() }); },
  });
}

export function useUpdateProtocol() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof oncologyService.updateProtocol>[1] }) =>
      oncologyService.updateProtocol(id, data),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: oncologyKeys.protocols() }); },
  });
}

export function useDeactivateProtocol() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => oncologyService.deactivateProtocol(id),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: oncologyKeys.protocols() }); },
  });
}

// Chemo Orders
export function useChemoOrders(params?: { patientId?: string; status?: string; date?: string; cancerDiagnosisId?: string; search?: string } & Paging) {
  return useQuery({
    queryKey: oncologyKeys.orderList(params),
    queryFn: () => oncologyService.listChemoOrders(params),
    placeholderData: keepPageWhilePaging(params),
  });
}

export function useChemoOrder(id: string) {
  return useQuery({
    queryKey: oncologyKeys.orderDetail(id),
    queryFn: () => oncologyService.getChemoOrder(id),
    enabled: !!id,
  });
}

/** Server-calculated doses for a new order; off until a protocol, cycle and day are chosen. */
export function useChemoOrderPreview(body: Parameters<typeof oncologyService.previewChemoOrder>[0] | null) {
  return useQuery({
    queryKey: [...oncologyKeys.orders(), 'preview', body],
    queryFn: () => oncologyService.previewChemoOrder(body!),
    enabled: !!body,
    retry: false,
  });
}

export function useCreateChemoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createChemoOrder,
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() }); },
  });
}

export function useUpdateChemoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof oncologyService.updateChemoOrder>[1] }) =>
      oncologyService.updateChemoOrder(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useSubmitChemoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => oncologyService.submitChemoOrder(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useApproveChemoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => oncologyService.approveChemoOrder(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useVerifyChemoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; secondVerifiedBy?: string; nurseVerificationChecklist?: Record<string, unknown>; drugPreparationDetails?: unknown[] }) =>
      oncologyService.verifyChemoOrder(id, body),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useUpdateAdministrationProgress() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof oncologyService.updateAdministrationProgress>[1] }) =>
      oncologyService.updateAdministrationProgress(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useStartAdministration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => oncologyService.startAdministration(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useCompleteAdministration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof oncologyService.completeAdministration>[1] }) =>
      oncologyService.completeAdministration(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useHoldChemoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => oncologyService.holdChemoOrder(id, reason),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useCancelChemoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => oncologyService.cancelChemoOrder(id, reason),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

export function useResumeChemoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => oncologyService.resumeChemoOrder(id, reason),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
      queryClient.invalidateQueries({ queryKey: oncologyKeys.orderDetail(id) });
    },
  });
}

// ── Catalog: Cancer Types ──────────────────────────────────────

export function useCancerTypes(params?: { search?: string; active?: string }) {
  return useQuery({
    queryKey: oncologyKeys.cancerTypeList(params),
    queryFn: () => oncologyService.listCancerTypes({ ...params, limit: 200 }),
  });
}

export function useCreateCancerType() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createCancerType,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.cancerTypes() }),
  });
}

export function useUpdateCancerType() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof oncologyService.updateCancerType>[1] }) =>
      oncologyService.updateCancerType(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.cancerTypes() }),
  });
}

// ── Catalog: Primary Sites ─────────────────────────────────────

export function usePrimarySites(params?: { search?: string; bodySystem?: string; active?: string }) {
  return useQuery({
    queryKey: oncologyKeys.primarySiteList(params),
    queryFn: () => oncologyService.listPrimarySites({ ...params, limit: 200 }),
  });
}

export function useCreatePrimarySite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createPrimarySite,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.primarySites() }),
  });
}

export function useUpdatePrimarySite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof oncologyService.updatePrimarySite>[1] }) =>
      oncologyService.updatePrimarySite(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.primarySites() }),
  });
}

// ── Catalog: Site Mappings ─────────────────────────────────────

export function useSiteMappings(params?: { cancerTypeId?: string; primarySiteId?: string; active?: string }) {
  return useQuery({
    queryKey: oncologyKeys.siteMappingList(params),
    queryFn: () => oncologyService.listSiteMappings({ ...params, limit: 500 }),
  });
}

export function useCreateSiteMapping() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createSiteMapping,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.siteMappings() }),
  });
}

export function useUpdateSiteMapping() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof oncologyService.updateSiteMapping>[1] }) =>
      oncologyService.updateSiteMapping(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.siteMappings() }),
  });
}

export function useDeleteSiteMapping() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => oncologyService.deleteSiteMapping(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.siteMappings() }),
  });
}

// ── Catalog: Histologies ───────────────────────────────────────

export function useHistologies(params?: { search?: string; behaviorCode?: string; active?: string }) {
  return useQuery({
    queryKey: oncologyKeys.histologyList(params),
    queryFn: () => oncologyService.listHistologies({ ...params, limit: 200 }),
  });
}

export function useCreateHistology() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createHistology,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.histologies() }),
  });
}

export function useUpdateHistology() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof oncologyService.updateHistology>[1] }) =>
      oncologyService.updateHistology(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: oncologyKeys.histologies() }),
  });
}

// ── Radiation Oncology Hooks ──────────────────────────────────

const radiationKeys = {
  all: [...oncologyKeys.all, 'radiation'] as const,
  prescriptions: () => [...radiationKeys.all, 'prescriptions'] as const,
  prescriptionList: (p?: Record<string, unknown>) => [...radiationKeys.prescriptions(), 'list', p] as const,
  prescriptionDetail: (id: string) => [...radiationKeys.prescriptions(), 'detail', id] as const,
  simulations: (prescriptionId: string) => [...radiationKeys.all, 'simulations', prescriptionId] as const,
  plans: (prescriptionId?: string) => [...radiationKeys.all, 'plans', prescriptionId] as const,
  planDetail: (id: string) => [...radiationKeys.all, 'plans', 'detail', id] as const,
  fractions: (planId: string) => [...radiationKeys.all, 'fractions', planId] as const,
  reviews: (prescriptionId: string) => [...radiationKeys.all, 'reviews', prescriptionId] as const,
  completion: (prescriptionId: string) => [...radiationKeys.all, 'completion', prescriptionId] as const,
};

export function useRadiationPrescriptions(params?: { patientId?: string; status?: string; search?: string } & Paging) {
  return useQuery({
    queryKey: radiationKeys.prescriptionList(params),
    queryFn: () => oncologyService.listRadiationPrescriptions(params),
    placeholderData: keepPageWhilePaging(params),
  });
}

export function useRadiationPrescription(id: string) {
  return useQuery({
    queryKey: radiationKeys.prescriptionDetail(id),
    queryFn: () => oncologyService.getRadiationPrescription(id),
    enabled: !!id,
  });
}

export function useCreateRadiationPrescription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createRadiationPrescription,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.prescriptions() }),
  });
}

export function useUpdateRadiationPrescription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      oncologyService.updateRadiationPrescription(id, data),
    onSuccess: (_data, { id }) => {
      queryClient.invalidateQueries({ queryKey: radiationKeys.prescriptionDetail(id) });
      queryClient.invalidateQueries({ queryKey: radiationKeys.prescriptions() });
    },
  });
}

export function useApproveRadiationPrescription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.approveRadiationPrescription,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.prescriptions() }),
  });
}

export function useActivateRadiationPrescription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.activateRadiationPrescription,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.prescriptions() }),
  });
}

export function useRadiationSimulations(prescriptionId: string) {
  return useQuery({
    queryKey: radiationKeys.simulations(prescriptionId),
    queryFn: () => oncologyService.listRadiationSimulations(prescriptionId),
    enabled: !!prescriptionId,
  });
}

export function useCreateRadiationSimulation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createRadiationSimulation,
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: radiationKeys.simulations(vars.prescriptionId as string) });
      queryClient.invalidateQueries({ queryKey: radiationKeys.prescriptionDetail(vars.prescriptionId as string) });
    },
  });
}

export function useRadiationPlans(prescriptionId?: string) {
  return useQuery({
    queryKey: radiationKeys.plans(prescriptionId),
    queryFn: () => oncologyService.listRadiationPlans({ prescriptionId }),
    enabled: !!prescriptionId,
  });
}

export function useRadiationPlan(id: string) {
  return useQuery({
    queryKey: radiationKeys.planDetail(id),
    queryFn: () => oncologyService.getRadiationPlan(id),
    enabled: !!id,
  });
}

export function useCreateRadiationPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createRadiationPlan,
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: radiationKeys.plans(vars.prescriptionId as string) });
      queryClient.invalidateQueries({ queryKey: radiationKeys.prescriptionDetail(vars.prescriptionId as string) });
    },
  });
}

export function useApproveRadiationPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.approveRadiationPlan,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.all }),
  });
}

export function useUpdateRadiationPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      oncologyService.updateRadiationPlan(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.all }),
  });
}

export function useRadiationFractions(planId: string) {
  return useQuery({
    queryKey: radiationKeys.fractions(planId),
    queryFn: () => oncologyService.listRadiationFractions(planId),
    enabled: !!planId,
  });
}

export function useBulkCreateFractions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ planId, data }: { planId: string; data: Record<string, unknown> }) =>
      oncologyService.bulkCreateFractions(planId, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.all }),
  });
}

export function useDeliverFraction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      oncologyService.deliverFraction(id, data),
    // Dates and totals on the prescription follow its fractions
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.all }),
  });
}

export function useUpdateRadiationFraction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      oncologyService.updateRadiationFraction(id, data),
    // Dates and totals on the prescription follow its fractions
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.all }),
  });
}

export function useMissFraction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Parameters<typeof oncologyService.missFraction>[1]) =>
      oncologyService.missFraction(id, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: radiationKeys.all }),
  });
}

export function useOnTreatmentReviews(prescriptionId: string) {
  return useQuery({
    queryKey: radiationKeys.reviews(prescriptionId),
    queryFn: () => oncologyService.listOnTreatmentReviews(prescriptionId),
    enabled: !!prescriptionId,
  });
}

export function useCreateOnTreatmentReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createOnTreatmentReview,
    onSuccess: (_data, vars) =>
      queryClient.invalidateQueries({ queryKey: radiationKeys.reviews(vars.prescriptionId as string) }),
  });
}

export function useCompletionSummary(prescriptionId: string) {
  return useQuery({
    queryKey: radiationKeys.completion(prescriptionId),
    queryFn: () => oncologyService.getCompletionSummary(prescriptionId),
    enabled: !!prescriptionId,
    retry: false,
  });
}

export function useCreateCompletionSummary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createCompletionSummary,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: radiationKeys.all });
    },
  });
}

// ── Cancer Patient Timeline ────────────────────────────────────────────────

export function usePatientTimeline(patientId: string, params?: {
  eventType?: string; fromDate?: string; toDate?: string; cancerDiagnosisId?: string;
}) {
  return useQuery({
    // Filters are part of the key so changing them refetches; mutations invalidate the patient prefix.
    queryKey: [...oncologyKeys.timeline(patientId), params ?? {}],
    queryFn: () => oncologyService.getTimeline(patientId, params),
    enabled: !!patientId,
  });
}

export function useCreateCustomTimelineEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createCustomTimelineEvent,
    onSuccess: (_data, vars) =>
      queryClient.invalidateQueries({ queryKey: oncologyKeys.timeline(vars.patientId) }),
  });
}

export function useDeleteTimelineEvent(patientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => oncologyService.deleteTimelineEvent(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: oncologyKeys.timeline(patientId) }),
  });
}

// Treatment schedules
export function useTreatmentPlans(params?: { patientId?: string; carePlanId?: string; cancerDiagnosisId?: string; status?: string; search?: string } & Paging, enabled = true) {
  return useQuery({
    queryKey: oncologyKeys.treatmentPlanList(params),
    queryFn: () => oncologyService.listTreatmentPlans(params),
    placeholderData: keepPageWhilePaging(params),
    enabled,
  });
}

export function useTreatmentPlan(id: string) {
  return useQuery({
    queryKey: oncologyKeys.treatmentPlanDetail(id),
    queryFn: () => oncologyService.getTreatmentPlan(id),
    enabled: !!id,
  });
}

export function useTreatmentDays(
  params: { date?: string; from?: string; to?: string; status?: string },
  enabled = true,
  /** Poll interval in ms (e.g. a day-care board on a wall screen); off by default. */
  refetchInterval: number | false = false,
) {
  return useQuery({
    queryKey: oncologyKeys.treatmentDays(params),
    queryFn: () => oncologyService.listTreatmentDays(params),
    enabled,
    refetchInterval,
  });
}

export function useCreateTreatmentPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: oncologyService.createTreatmentPlan,
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: oncologyKeys.treatmentPlans() }); },
  });
}

/** Mutations on an existing plan; each returns the refreshed plan. */
export function useTreatmentPlanActions(planId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (plan: Awaited<ReturnType<typeof oncologyService.getTreatmentPlan>>) => {
    queryClient.setQueryData(oncologyKeys.treatmentPlanDetail(planId), plan);
    queryClient.invalidateQueries({ queryKey: oncologyKeys.treatmentPlans() });
    // Hold, cancel, delay and re-dosing reach the plan's orders too
    queryClient.invalidateQueries({ queryKey: oncologyKeys.orders() });
  };
  return {
    update: useMutation({
      mutationFn: (body: Parameters<typeof oncologyService.updateTreatmentPlan>[1]) => oncologyService.updateTreatmentPlan(planId, body),
      onSuccess,
    }),
    delayCycle: useMutation({
      mutationFn: ({ cycleNumber, ...body }: { cycleNumber: number; days: number; reason?: string }) =>
        oncologyService.delayTreatmentCycle(planId, cycleNumber, body),
      onSuccess,
    }),
    setDoseLevel: useMutation({
      mutationFn: ({ cycleNumber, ...body }: { cycleNumber: number; doseLevel: number; applyToLaterCycles?: boolean }) =>
        oncologyService.setTreatmentCycleDoseLevel(planId, cycleNumber, body),
      onSuccess,
    }),
    updateDay: useMutation({
      mutationFn: ({ dayId, ...body }: { dayId: string; status?: string; reason?: string; notes?: string }) =>
        oncologyService.updateTreatmentDay(dayId, body),
      onSuccess,
    }),
    createOrder: useMutation({
      mutationFn: (dayId: string) => oncologyService.createOrderForTreatmentDay(dayId),
      onSuccess: (res) => {
        onSuccess(res.plan);
      },
    }),
  };
}
