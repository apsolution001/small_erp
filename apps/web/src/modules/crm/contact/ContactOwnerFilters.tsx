import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import { SearchableSelect } from '@/core/options/SearchableSelect';
import type { ContactOwnerFilter } from './contact.api';
import {
  CONTACT_OWNER_KINDS,
  isContactOwnerType,
  OWNER_TYPE_OPTIONS,
  ownerTypeLabel,
} from './contact-owners';

/** The dropdown's value for "every owner type" (never sent to the API). */
const ALL = 'all';

/**
 * The owner filter of CRM → Contact Persons: an owner type (Customer / Supplier / Lead), then one
 * owner of that type from its dropdown. Another type clears the owner. Kept in the URL by the page
 * (`withOwnerParams`), so a link from a customer's page opens the list filtered to it.
 */
export function ContactOwnerFilters({
  filter,
  onChange,
}: {
  filter: ContactOwnerFilter;
  onChange: (filter: ContactOwnerFilter) => void;
}) {
  const { ownerType } = filter;
  return (
    <>
      <SearchableSelect
        aria-label="Belongs to"
        width="fit"
        options={[{ value: ALL, label: 'Everyone' }, ...OWNER_TYPE_OPTIONS]}
        value={ownerType ?? ALL}
        onChange={(value) => {
          onChange({ ownerType: isContactOwnerType(value) ? value : null, ownerId: null });
        }}
      />
      {ownerType !== null && (
        <div className="w-64">
          <OptionsCombobox
            // Keyed by type: the dropdown starts afresh on the new type's records.
            key={ownerType}
            source={CONTACT_OWNER_KINDS[ownerType].source}
            value={filter.ownerId}
            placeholder={`Every ${ownerTypeLabel(ownerType).toLowerCase()}`}
            clearable
            onChange={(id) => {
              onChange({ ownerType, ownerId: id });
            }}
          />
        </div>
      )}
    </>
  );
}
