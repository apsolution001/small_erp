/** Title, description and Save label of the quotation and sales order forms, per posting setting. */
import { describe, expect, it } from 'vitest';
import { salesFormTexts, type SalesFormWords } from './sales-form-texts';

const WORDS: SalesFormWords = {
  entity: 'quotation',
  posted: 'sent',
  postWhen: 'when it is final',
};
const DRAFT = { status: 'DRAFT', number: null };
const POSTED = { status: 'SENT', number: 'QUO-1226-0007' };

describe('salesFormTexts', () => {
  it.each([
    ['a new document', null, 'New quotation'],
    ['a draft', DRAFT, 'Edit draft quotation'],
  ])('%s, posting on: saved as a draft, posted later', (_name, record, title) => {
    expect(salesFormTexts(WORDS, record, true)).toEqual({
      title,
      description: 'Saved as a draft. Post it when it is final: it then gets its number.',
      saveLabel: 'Save draft',
    });
  });

  it.each([
    ['a new document', null, 'New quotation'],
    ['a draft', DRAFT, 'Edit draft quotation'],
  ])('%s, posting off: saving posts it', (_name, record, title) => {
    expect(salesFormTexts(WORDS, record, false)).toEqual({
      title,
      description: 'Saving gives it its number and marks it sent.',
      saveLabel: 'Save quotation',
    });
  });

  it.each([true, false])('a posted document, posting required = %s: the same texts', (required) => {
    expect(salesFormTexts(WORDS, POSTED, required)).toEqual({
      title: 'Edit quotation QUO-1226-0007',
      description: 'This quotation is already sent. Your changes apply as soon as you save.',
      saveLabel: 'Save quotation',
    });
  });

  it('uses the words of the document', () => {
    const words = { entity: 'sales order', posted: 'confirmed', postWhen: 'later' };
    expect(salesFormTexts(words, null, false)).toEqual({
      title: 'New sales order',
      description: 'Saving gives it its number and marks it confirmed.',
      saveLabel: 'Save sales order',
    });
  });
});
