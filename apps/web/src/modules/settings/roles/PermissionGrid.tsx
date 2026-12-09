import type { PermissionKey } from '@erp/shared';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  ACTION_LABELS,
  columnState,
  gridColumns,
  gridGroups,
  isTicked,
  rowState,
  toggleCell,
  toggleColumn,
  toggleRow,
} from './permission-grid';

// Built once from the registry: new screens and actions appear without touching this file.
const COLUMNS = gridColumns();
const GROUPS = gridGroups();

/**
 * The permission tick-grid (rules in `permission-grid.ts`). Editable when `onChange` is given:
 * one box per offered action, a row "All" and a column "All". Without `onChange` it is read-only
 * (View page): the same boxes, disabled, without the "All" toggles.
 */
export function PermissionGrid({
  value,
  onChange,
  invalid = false,
  describedBy,
}: {
  value: readonly PermissionKey[];
  onChange?: (next: PermissionKey[]) => void;
  invalid?: boolean;
  describedBy?: string | undefined;
}) {
  const editable = onChange !== undefined;
  const boxProps = {
    disabled: !editable,
    'aria-invalid': invalid || undefined,
    'aria-describedby': describedBy,
  };

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Screen</TableHead>
          {editable && <TableHead>All</TableHead>}
          {COLUMNS.map((action) => (
            <TableHead key={action}>{ACTION_LABELS[action]}</TableHead>
          ))}
        </TableRow>
        {editable && (
          <TableRow>
            <TableHead>All screens</TableHead>
            <TableHead />
            {COLUMNS.map((action) => (
              <TableHead key={action}>
                <Checkbox
                  {...boxProps}
                  aria-label={`${ACTION_LABELS[action]} on all screens`}
                  checked={columnState(value, action) === 'all'}
                  onCheckedChange={(checked) => {
                    onChange(toggleColumn(value, action, checked === true));
                  }}
                />
              </TableHead>
            ))}
          </TableRow>
        )}
      </TableHeader>
      <TableBody>
        {GROUPS.map((group) => [
          <TableRow key={group.id}>
            <TableHead colSpan={COLUMNS.length + (editable ? 2 : 1)} scope="colgroup">
              {group.label}
            </TableHead>
          </TableRow>,
          ...group.rows.map((row) => (
            <TableRow key={row.screen}>
              <TableCell>{row.label}</TableCell>
              {editable && (
                <TableCell>
                  <Checkbox
                    {...boxProps}
                    aria-label={`${row.label}: all actions`}
                    checked={rowState(value, row.screen) === 'all'}
                    onCheckedChange={(checked) => {
                      onChange(toggleRow(value, row.screen, checked === true));
                    }}
                  />
                </TableCell>
              )}
              {COLUMNS.map((action) => (
                <TableCell key={action}>
                  {row.actions.includes(action) && (
                    <Checkbox
                      {...boxProps}
                      aria-label={`${row.label}: ${ACTION_LABELS[action]}`}
                      checked={isTicked(value, row.screen, action)}
                      onCheckedChange={
                        editable
                          ? (checked) => {
                              onChange(toggleCell(value, row.screen, action, checked === true));
                            }
                          : undefined
                      }
                    />
                  )}
                </TableCell>
              ))}
            </TableRow>
          )),
        ])}
      </TableBody>
    </Table>
  );
}
