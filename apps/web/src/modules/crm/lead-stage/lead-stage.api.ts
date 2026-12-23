/**
 * CRM → Lead stages: the company's own pipeline stages (contract `crm/lead-stages.ts`). Read by
 * the lead form, the lead list filter, the pipeline board and Company settings → CRM; edited only
 * in Company settings → CRM.
 *
 *   GET  /crm/lead-stages                      every stage (incl. inactive), pipeline order → useStages
 *   POST /crm/lead-stages            { name }  a new OPEN stage (added before Won)          → useCreate
 *   PATCH /crm/lead-stages/:id       { name }  rename (any kind)                            → useRename
 *   PUT  /crm/lead-stages/order      { ids }   every OPEN stage id in the new order         → useReorder
 *   PUT  /crm/lead-stages/quotation-stage  { stageId }  where a quotation moves the lead,
 *                                              null = nowhere                 → useSetQuotationStage
 *   POST /crm/lead-stages/:id/deactivate | activate   OPEN stages only                      → useSetActive
 *
 * GET is open to every signed-in user; writes need `masters.company.edit` (checked by the API).
 * Every write refreshes the stage list (names, order, active state and lead counts) and the lead
 * screens, which show the stage names. The answers of the writes are not read (except the
 * quotation stage's, which is the whole list): the list is fetched again, so the screen always
 * shows the server's order and counts.
 */
import {
  leadStageListResponseSchema,
  type LeadQuotationStageInput,
  type LeadStageInput,
  type LeadStageOrderInput,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/core/api/client';

const PATH = '/crm/lead-stages';

/**
 * The lead screens' query-key prefix (`leadApi.keys.all`). Written out here instead of imported:
 * the lead api imports these stage keys, and a stage rename must refresh every lead screen.
 */
const LEADS_KEY = ['crm', 'lead'] as const;

export const leadStageKeys = {
  all: ['crm', 'leadStage'] as const,
  list: ['crm', 'leadStage', 'list'] as const,
};

/** Write answers are not used (the list is refetched), so any body is accepted. */
const ignoredAnswer = z.unknown();

/** After any stage write: the stage list and every lead screen (they show stage names). */
function useAfterStageChange() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: leadStageKeys.all });
    void queryClient.invalidateQueries({ queryKey: LEADS_KEY });
  };
}

export const leadStageApi = {
  keys: leadStageKeys,

  /** Every stage of the company in pipeline order (OPEN…, Won, Lost), inactive ones included. */
  useStages() {
    return useQuery({
      queryKey: leadStageKeys.list,
      queryFn: ({ signal }) => api.get(PATH, leadStageListResponseSchema, { signal }),
      select: (data) => data.items,
    });
  },

  useCreate() {
    const afterChange = useAfterStageChange();
    return useMutation({
      mutationFn: (input: LeadStageInput) => api.post(PATH, ignoredAnswer, input),
      onSuccess: afterChange,
    });
  },

  useRename(id: string) {
    const afterChange = useAfterStageChange();
    return useMutation({
      mutationFn: (input: LeadStageInput) => api.patch(`${PATH}/${id}`, ignoredAnswer, input),
      onSuccess: afterChange,
    });
  },

  useReorder() {
    const afterChange = useAfterStageChange();
    return useMutation({
      mutationFn: (input: LeadStageOrderInput) => api.put(`${PATH}/order`, ignoredAnswer, input),
      onSuccess: afterChange,
    });
  },

  /**
   * The stage a lead moves to when a quotation is created for it; `null` = leads are not moved.
   * The answer is the whole pipeline and goes straight into the cache, so the dropdown does not
   * jump back to the old choice while the list is fetched again.
   */
  useSetQuotationStage() {
    const queryClient = useQueryClient();
    const afterChange = useAfterStageChange();
    return useMutation({
      mutationFn: (input: LeadQuotationStageInput) =>
        api.put(`${PATH}/quotation-stage`, leadStageListResponseSchema, input),
      onSuccess: (data) => {
        queryClient.setQueryData(leadStageKeys.list, data);
        afterChange();
      },
    });
  },

  /** `true` activates, `false` deactivates (OPEN stages only; the API refuses the last one). */
  useSetActive(id: string) {
    const afterChange = useAfterStageChange();
    return useMutation({
      mutationFn: (active: boolean) =>
        api.post(`${PATH}/${id}/${active ? 'activate' : 'deactivate'}`, ignoredAnswer),
      onSuccess: afterChange,
    });
  },
};
