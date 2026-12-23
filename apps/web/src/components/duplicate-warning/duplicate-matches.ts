/**
 * How one duplicate match is named and where it links to. Pure.
 *
 *   Acme Traders (Customer CUS-0001)
 *   Ravi Patel (Contact person of Shree Steels) (inactive)
 *   Meena Shah (Lead) (closed)
 *
 * A lead has no Active switch: the API reports a lead in a Won or Lost stage as not active, so an
 * inactive lead reads "(closed)"; every other kind reads "(inactive)".
 */
import { DUPLICATE_RECORD_TYPES, type DuplicateMatch } from '@erp/shared';
import { contactPaths } from '@/modules/crm/contact/contact.api';
import { leadPaths } from '@/modules/crm/lead/lead.api';
import { customerPaths } from '@/modules/masters/customer/customer.api';
import { supplierPaths } from '@/modules/masters/supplier/supplier.api';

function kindText(match: DuplicateMatch): string {
  const kind = DUPLICATE_RECORD_TYPES[match.type];
  if (match.owner !== null) return `${kind} of ${match.owner.name}`;
  return match.code === null ? kind : `${kind} ${match.code}`;
}

export function duplicateMatchLabel(match: DuplicateMatch): string {
  const label = `${match.name} (${kindText(match)})`;
  if (match.isActive) return label;
  return `${label} ${match.type === 'LEAD' ? '(closed)' : '(inactive)'}`;
}

/** The match's View page. */
export function duplicateMatchPath(match: DuplicateMatch): string {
  switch (match.type) {
    case 'CUSTOMER':
      return customerPaths.view(match.id);
    case 'SUPPLIER':
      return supplierPaths.view(match.id);
    case 'LEAD':
      return leadPaths.view(match.id);
    case 'CONTACT_PERSON':
      return contactPaths.view(match.id);
  }
}
