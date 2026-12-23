import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import { userOptions } from './user-options';

/** "Assigned to" filter (users combobox, server-searched) of the Leads list and board. */
export function AssigneeFilter({
  assignedToId,
  onChange,
}: {
  assignedToId: string | null;
  onChange: (assignedToId: string | null) => void;
}) {
  return (
    <div>
      <OptionsCombobox
        source={userOptions}
        value={assignedToId}
        placeholder="Assigned to anyone"
        clearable
        onChange={(id) => {
          onChange(id);
        }}
      />
    </div>
  );
}
