import { describe, expect, it } from 'vitest';
import { itemInputSchema } from './item.js';

const NOS = '0b4a4f0e-8f3a-4c1e-9d0a-0f0f0f0f0f0f';
const BOX = '1c5b5a1f-9a4b-4d2f-8e1b-1a1a1a1a1a1a';

const parse = (second: object) =>
  itemInputSchema.safeParse({
    code: 'CLIP',
    name: 'Clip',
    itemType: 'RM',
    uomId: NOS,
    gstRate: 18,
    ...second,
  });

/** The first issue as [path, message]. */
function issueOf(second: object) {
  const [issue] = parse(second).error?.issues ?? [];
  return issue && [issue.path.join('.'), issue.message];
}

describe('second unit of an item', () => {
  it('is optional: left out, null and an empty size all mean none', () => {
    for (const second of [
      {},
      { secondUomId: null, secondUomFactor: null },
      { secondUomId: null, secondUomFactor: '' },
      { secondUomId: null, secondUomFactor: '  ' },
    ]) {
      expect(parse(second).data).toMatchObject({ secondUomId: null, secondUomFactor: null });
    }
  });

  it('takes a unit and its size together', () => {
    expect(parse({ secondUomId: BOX, secondUomFactor: ' 12 ' }).data).toMatchObject({
      secondUomId: BOX,
      secondUomFactor: '12',
    });
    expect(issueOf({ secondUomId: BOX })).toEqual([
      'secondUomFactor',
      'Enter how many main units the second unit holds.',
    ]);
    expect(issueOf({ secondUomFactor: '12' })).toEqual(['secondUomId', 'Choose the second unit.']);
  });

  it('refuses the main unit itself, a size of 0 and more than 3 decimals', () => {
    expect(issueOf({ secondUomId: NOS, secondUomFactor: '12' })).toEqual([
      'secondUomId',
      'Choose a unit other than the main unit.',
    ]);
    expect(issueOf({ secondUomId: BOX, secondUomFactor: '0' })).toEqual([
      'secondUomFactor',
      'Enter a number above 0.',
    ]);
    expect(issueOf({ secondUomId: BOX, secondUomFactor: '12.3456' })).toEqual([
      'secondUomFactor',
      'Enter a quantity with up to 3 decimals.',
    ]);
    expect(parse({ secondUomId: BOX, secondUomFactor: '-12' }).success).toBe(false);
  });
});
