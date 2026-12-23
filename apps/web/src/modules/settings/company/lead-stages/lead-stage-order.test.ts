import type { LeadStage } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { moveOpenStage, openStages } from './lead-stage-order';

function stage(id: string, kind: LeadStage['kind'] = 'OPEN', isActive = true): LeadStage {
  return { id, name: id, kind, sortOrder: 1, isActive, isQuotationStage: false, leadCount: 0 };
}

const A = stage('a');
const B = stage('b', 'OPEN', false);
const C = stage('c');
const WON = stage('won', 'WON');
const LOST = stage('lost', 'LOST');
const PIPELINE = [A, B, C, WON, LOST];

describe('lead stage order', () => {
  it('the open stages are every OPEN stage in order, inactive ones included', () => {
    expect(openStages(PIPELINE).map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('moving up or down sends EVERY open stage id in the new order (never Won / Lost)', () => {
    expect(moveOpenStage(PIPELINE, 'c', 'up')).toEqual(['a', 'c', 'b']);
    expect(moveOpenStage(PIPELINE, 'a', 'down')).toEqual(['b', 'a', 'c']);
    expect(moveOpenStage(PIPELINE, 'b', 'up')).toEqual(['b', 'a', 'c']);
  });

  it('the first cannot move up, the last open cannot move down', () => {
    expect(moveOpenStage(PIPELINE, 'a', 'up')).toBeNull();
    expect(moveOpenStage(PIPELINE, 'c', 'down')).toBeNull();
  });

  it('Won, Lost and an unknown id never move', () => {
    for (const id of ['won', 'lost', 'nope']) {
      expect(moveOpenStage(PIPELINE, id, 'up')).toBeNull();
      expect(moveOpenStage(PIPELINE, id, 'down')).toBeNull();
    }
  });

  it('does not change the list it was given', () => {
    const before = PIPELINE.map((s) => s.id);
    moveOpenStage(PIPELINE, 'c', 'up');
    expect(PIPELINE.map((s) => s.id)).toEqual(before);
  });
});
