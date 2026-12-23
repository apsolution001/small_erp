import type { Contact } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { contactDuplicateExclude } from './contact-form';

const CUSTOMER = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const OTHER_CUSTOMER = '1c0b5d9f-7d3a-4a8f-8e54-1a7b4d2e3f6c';
const LEAD = '2d1c6e0a-8e4b-4b9a-9f65-2b8c5e3f4a7d';

const SAVED: Contact = {
  id: '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f9a',
  owner: { type: 'CUSTOMER', id: CUSTOMER, code: 'CUS-0001', name: 'Acme' },
  name: 'Seema Shah',
  designation: null,
  mobile: '9876543210',
  email: null,
  isPrimary: true,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

describe('contactDuplicateExclude', () => {
  it('a new person leaves out its chosen owner (and so the owner’s people)', () => {
    expect(contactDuplicateExclude(null, { ownerType: 'LEAD', ownerId: LEAD })).toEqual({
      type: 'LEAD',
      id: LEAD,
    });
  });

  it('a new person without an owner yet leaves out nothing', () => {
    expect(contactDuplicateExclude(null, { ownerType: 'CUSTOMER', ownerId: '' })).toBeNull();
    expect(contactDuplicateExclude(null, { ownerType: '', ownerId: CUSTOMER })).toBeNull();
    expect(contactDuplicateExclude(null, { ownerType: 'ITEM', ownerId: CUSTOMER })).toBeNull();
  });

  it('a saved person under the same owner leaves out that owner', () => {
    expect(contactDuplicateExclude(SAVED, { ownerType: 'CUSTOMER', ownerId: CUSTOMER })).toEqual({
      type: 'CUSTOMER',
      id: CUSTOMER,
    });
  });

  it('a saved person being moved to another owner leaves out only itself', () => {
    expect(
      contactDuplicateExclude(SAVED, { ownerType: 'CUSTOMER', ownerId: OTHER_CUSTOMER }),
    ).toEqual({ type: 'CONTACT_PERSON', id: SAVED.id });
    expect(contactDuplicateExclude(SAVED, { ownerType: 'LEAD', ownerId: CUSTOMER })).toEqual({
      type: 'CONTACT_PERSON',
      id: SAVED.id,
    });
    expect(contactDuplicateExclude(SAVED, { ownerType: 'CUSTOMER', ownerId: '' })).toEqual({
      type: 'CONTACT_PERSON',
      id: SAVED.id,
    });
  });
});
