import { DASHBOARD_WIDGETS, type DashboardWidgetId } from '@erp/shared';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** "Add widget": the widgets the user may see that are not on the dashboard yet. */
export function AddWidgetMenu({
  available,
  onAdd,
}: {
  available: readonly DashboardWidgetId[];
  onAdd: (id: DashboardWidgetId) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={available.length === 0}>
          <Plus data-icon="inline-start" />
          Add widget
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Add a widget</DropdownMenuLabel>
        {available.map((id) => (
          <DropdownMenuItem
            key={id}
            onSelect={() => {
              onAdd(id);
            }}
          >
            <div className="flex flex-col">
              <span>{DASHBOARD_WIDGETS[id].title}</span>
              <span className="text-muted-foreground">{DASHBOARD_WIDGETS[id].description}</span>
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
