import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import type { ContactOwnerFilter } from './contact.api';
import {
  CONTACT_OWNER_KINDS,
  isContactOwnerType,
  OWNER_TYPE_OPTIONS,
  ownerTypeLabel,
} from './contact-owners';

/** Radix Select has no empty value, so "every owner type" is this sentinel (never sent to the API). */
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
      <Select
        value={ownerType ?? ALL}
        onValueChange={(value) => {
          onChange({ ownerType: isContactOwnerType(value) ? value : null, ownerId: null });
        }}
      >
        <SelectTrigger aria-label="Belongs to">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Everyone</SelectItem>
          {OWNER_TYPE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
