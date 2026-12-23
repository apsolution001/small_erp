/**
 * The quotation stage contract (owner 2026-12-23): the default pipeline marks exactly one OPEN
 * stage, the choice is an id or an explicit null, and the quotation list takes a lead id.
 */
import { describe, expect, it } from 'vitest';
import { quotationListQuerySchema } from '../sales/quotation.js';
import { DEFAULT_LEAD_STAGES, leadQuotationStageInputSchema } from './lead-stages.js';

const ID = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';

describe('quotation stage', () => {
  it('the default pipeline marks exactly one stage: Proposal, which is OPEN', () => {
    expect(DEFAULT_LEAD_STAGES.filter((stage) => stage.isQuotationStage)).toEqual([
      { name: 'Proposal', kind: 'OPEN', isQuotationStage: true },
    ]);
  });

  it('takes a stage id or null; a missing or malformed id is never read as "clear"', () => {
    expect(leadQuotationStageInputSchema.parse({ stageId: ID })).toEqual({ stageId: ID });
    expect(leadQuotationStageInputSchema.parse({ stageId: null })).toEqual({ stageId: null });
    for (const body of [{}, { stageId: '' }, { stageId: 'Proposal' }]) {
      expect(leadQuotationStageInputSchema.safeParse(body).success).toBe(false);
    }
  });
});

describe('quotation list query', () => {
  it('leadId is optional and must be an id', () => {
    expect(quotationListQuerySchema.parse({}).leadId).toBeUndefined();
    expect(quotationListQuerySchema.parse({ leadId: ID }).leadId).toBe(ID);
    expect(quotationListQuerySchema.safeParse({ leadId: 'x' }).success).toBe(false);
  });
});
