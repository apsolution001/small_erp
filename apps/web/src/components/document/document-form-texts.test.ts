/** Title, description and Save label of a document form, per posting setting. */
import { describe, expect, it } from 'vitest';
import { documentFormTexts, type DocumentFormWords } from './document-form-texts';

const WORDS: DocumentFormWords = {
  entity: 'quotation',
  posted: 'sent',
  draftNote: 'Saved as a draft. Post it when it is final: it then gets its number.',
  savedNote: 'Saving gives it its number and marks it sent.',
};
const DRAFT = { status: 'DRAFT', number: null };
const POSTED = { status: 'SENT', number: 'QUO-1226-0007' };

describe('documentFormTexts', () => {
  it.each([
    ['a new document', null, 'New quotation'],
    ['a draft', DRAFT, 'Edit draft quotation'],
  ])('%s, posting on: saved as a draft, posted later', (_name, record, title) => {
    expect(documentFormTexts(WORDS, record, true)).toEqual({
      title,
      description: 'Saved as a draft. Post it when it is final: it then gets its number.',
      saveLabel: 'Save draft',
    });
  });

  it.each([
    ['a new document', null, 'New quotation'],
    ['a draft', DRAFT, 'Edit draft quotation'],
  ])('%s, posting off: saving posts it', (_name, record, title) => {
    expect(documentFormTexts(WORDS, record, false)).toEqual({
      title,
      description: 'Saving gives it its number and marks it sent.',
      saveLabel: 'Save quotation',
    });
  });

  it.each([true, false])('a posted document, posting required = %s: the same texts', (required) => {
    expect(documentFormTexts(WORDS, POSTED, required)).toEqual({
      title: 'Edit quotation QUO-1226-0007',
      description: 'This quotation is already sent. Your changes apply as soon as you save.',
      saveLabel: 'Save quotation',
    });
  });

  it('uses the words of the document', () => {
    const words = {
      entity: 'goods receipt',
      posted: 'posted',
      draftNote: 'Draft note.',
      savedNote: 'Saving adds the quantities to stock.',
    };
    expect(documentFormTexts(words, null, false)).toEqual({
      title: 'New goods receipt',
      description: 'Saving adds the quantities to stock.',
      saveLabel: 'Save goods receipt',
    });
  });
});
