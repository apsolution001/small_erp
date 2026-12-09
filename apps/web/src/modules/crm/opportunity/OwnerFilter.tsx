import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import { opportunityApi } from './opportunity.api';

/** Owner filter (users combobox, server-searched), on the list and the board. */
export function OwnerFilter({
  ownerId,
  onChange,
}: {
  ownerId: string | null;
  onChange: (ownerId: string | null) => void;
}) {
  return (
    <div className="w-56">
      <OptionsCombobox
        source={opportunityApi.userOptions}
        value={ownerId}
        placeholder="All owners"
        clearable
        onChange={(id) => {
          onChange(id);
        }}
      />
    </div>
  );
}
