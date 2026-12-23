import type { LeadStage } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  activeLeadStages,
  firstOpenStage,
  leadStageBadgeVariant,
  leadStageKindLabel,
  leadStageOptions,
} from './lead-stage-display';

function stage(id: string, name: string, overrides: Partial<LeadStage> = {}): LeadStage {
  return {
    id,
    name,
    kind: 'OPEN',
    sortOrder: 1,
    isActive: true,
    isQuotationStage: false,
    leadCount: 0,
    ...overrides,
  };
}

const NEW = stage('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', 'New', { isActive: false });
const CONTACTED = stage('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e', 'Contacted');
const PROPOSAL = stage('3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f', 'Proposal', {
  isQuotationStage: true,
});
const WON = stage('4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f8a', 'Won', { kind: 'WON' });
const LOST = stage('5e6f7a8b-9c0d-4e1f-8a2b-4c5d6e7f8a9b', 'Lost', { kind: 'LOST' });
const PIPELINE = [NEW, CONTACTED, PROPOSAL, WON, LOST];

describe('lead stage display', () => {
  it('labels the kinds and gives Won / Lost their own badge look', () => {
    expect(leadStageKindLabel('OPEN')).toBe('Open');
    expect(leadStageKindLabel('WON')).toBe('Won');
    expect(leadStageKindLabel('LOST')).toBe('Lost');
    expect(leadStageBadgeVariant('OPEN')).toBe('secondary');
    expect(leadStageBadgeVariant('WON')).toBe('default');
    expect(leadStageBadgeVariant('LOST')).toBe('destructive');
  });

  it('offers only active stages, in pipeline order', () => {
    expect(activeLeadStages(PIPELINE).map((s) => s.name)).toEqual([
      'Contacted',
      'Proposal',
      'Won',
      'Lost',
    ]);
  });

  it('a new lead starts in the first ACTIVE open stage; none → null', () => {
    expect(firstOpenStage(PIPELINE)).toBe(CONTACTED);
    expect(firstOpenStage([NEW, WON, LOST])).toBeNull();
    expect(firstOpenStage([])).toBeNull();
  });
});

describe('leadStageOptions', () => {
  it('lists the active stages as options', () => {
    expect(leadStageOptions(PIPELINE)).toEqual([
      { value: CONTACTED.id, label: 'Contacted' },
      { value: PROPOSAL.id, label: 'Proposal' },
      { value: WON.id, label: 'Won' },
      { value: LOST.id, label: 'Lost' },
    ]);
  });

  it('keeps a saved lead’s inactive stage, marked "(inactive)", at the end', () => {
    const options = leadStageOptions(PIPELINE, { id: NEW.id, name: 'New', kind: 'OPEN' });
    expect(options.at(-1)).toEqual({ value: NEW.id, label: 'New (inactive)' });
    expect(options).toHaveLength(5);
  });

  it('does not repeat or mark a current stage that is active', () => {
    const options = leadStageOptions(PIPELINE, { id: WON.id, name: 'Won', kind: 'WON' });
    expect(options.filter((option) => option.value === WON.id)).toEqual([
      { value: WON.id, label: 'Won' },
    ]);
    expect(options.some((option) => option.label.includes('(inactive)'))).toBe(false);
  });

  it('shows the current stage while the stage list is not loaded yet', () => {
    expect(leadStageOptions([], { id: WON.id, name: 'Won', kind: 'WON' })).toEqual([
      { value: WON.id, label: 'Won (inactive)' },
    ]);
  });
});
