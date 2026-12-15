import { DASHBOARD_WIDGETS, type DashboardWidgetId } from '@erp/shared';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { groupWidgetsByModule } from '../widget-groups';

/**
 * "Add widget" (Customize mode): a side panel listing the widgets the user may see that are not on
 * the dashboard yet, under their module heading, each with its one-line description. Adding one
 * closes the panel.
 */
export function AddWidgetPanel({
  available,
  onAdd,
}: {
  available: readonly DashboardWidgetId[];
  onAdd: (id: DashboardWidgetId) => void;
}) {
  const [open, setOpen] = useState(false);
  const groups = groupWidgetsByModule(available);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline">
          <Plus data-icon="inline-start" />
          Add widget
        </Button>
      </SheetTrigger>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>Add widget</SheetTitle>
          <SheetDescription>
            {groups.length === 0
              ? 'All widgets you can use are already on your dashboard.'
              : 'Pick a card or chart for your dashboard.'}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-4">
          {groups.map((group) => (
            <section key={group.id} aria-label={group.label} className="flex flex-col gap-2">
              <h3 className="text-sm font-medium text-muted-foreground">{group.label}</h3>
              <ItemGroup>
                {group.widgets.map((id) => {
                  const widget = DASHBOARD_WIDGETS[id];
                  return (
                    <Item key={id} variant="outline" size="sm">
                      <ItemContent>
                        <ItemTitle>
                          {widget.title}
                          <Badge variant="secondary">{widget.kind}</Badge>
                        </ItemTitle>
                        <ItemDescription>{widget.description}</ItemDescription>
                      </ItemContent>
                      <ItemActions>
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Add ${widget.title}`}
                          onClick={() => {
                            onAdd(id);
                            setOpen(false);
                          }}
                        >
                          <Plus data-icon="inline-start" />
                          Add
                        </Button>
                      </ItemActions>
                    </Item>
                  );
                })}
              </ItemGroup>
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
