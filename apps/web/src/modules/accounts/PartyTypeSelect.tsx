import type { UrlFilters } from '@/components/document/use-document-list';
import { SearchableSelect } from '@/core/options/SearchableSelect';
import { PARTY_SIDES, REPORT_SIDES, sideOf } from './party-sides';

/** Suppliers or customers (`?partyType=`); switching clears the chosen party. */
export function PartyTypeSelect({
  urlFilters,
}: {
  urlFilters: UrlFilters<'partyType' | 'partyId'>;
}) {
  return (
    <SearchableSelect
      aria-label="Party type"
      width="fit"
      options={REPORT_SIDES.map((side) => ({ value: side, label: `${PARTY_SIDES[side].label}s` }))}
      value={sideOf(urlFilters.values.partyType)}
      onChange={(value) => {
        urlFilters.set({ partyType: value, partyId: null });
      }}
    />
  );
}
