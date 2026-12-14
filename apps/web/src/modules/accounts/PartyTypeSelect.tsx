import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { UrlFilters } from '@/components/document/use-document-list';
import { PARTY_SIDES, REPORT_SIDES, sideOf } from './party-sides';

/** Suppliers or customers (`?partyType=`); switching clears the chosen party. */
export function PartyTypeSelect({
  urlFilters,
}: {
  urlFilters: UrlFilters<'partyType' | 'partyId'>;
}) {
  return (
    <Select
      value={sideOf(urlFilters.values.partyType)}
      onValueChange={(value) => {
        urlFilters.set({ partyType: value, partyId: null });
      }}
    >
      <SelectTrigger aria-label="Party type">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {REPORT_SIDES.map((side) => (
          <SelectItem key={side} value={side}>
            {`${PARTY_SIDES[side].label}s`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
