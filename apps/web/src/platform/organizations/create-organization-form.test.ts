import { organizationCreateInputSchema } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  CREATE_ORGANIZATION_FIELDS,
  emptyCreateOrganizationValues,
  toCreateOrganizationInput,
} from './create-organization-form';

describe('create organization form', () => {
  it('starts empty and names every field the API can put an error under', () => {
    const empty = emptyCreateOrganizationValues();
    expect(Object.keys(empty).sort()).toEqual([...CREATE_ORGANIZATION_FIELDS].sort());
    expect(Object.values(empty).every((value) => value === '')).toBe(true);
  });

  it('sends the values as typed, and the shared contract parses them', () => {
    const input = toCreateOrganizationInput({
      companyName: ' Free Co ',
      name: ' Asha ',
      email: ' Asha@Example.COM ',
      mobile: '',
      freeUntil: '2027-02-28',
      seats: '5',
    });
    expect(organizationCreateInputSchema.parse(input)).toEqual({
      companyName: 'Free Co',
      name: 'Asha',
      email: 'asha@example.com',
      mobile: null,
      freeUntil: '2027-02-28',
      seats: 5,
    });
  });

  it('never sends a password: the API generates the temporary one', () => {
    expect(toCreateOrganizationInput(emptyCreateOrganizationValues())).not.toHaveProperty(
      'password',
    );
  });
});
