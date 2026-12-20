/**
 * Query-key prefix of CRM → Contact Persons (`contactApi`, `['crm', 'contact', …]`). Kept here, not
 * in the contact module, so the owner screens (customer, supplier, lead) can refresh that screen
 * after saving their people without importing it (the contact module imports them).
 */
export const CONTACT_PERSONS_QUERY_KEY = ['crm', 'contact'] as const;
