import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/core/lib/cn';
import { nextSort } from './list-state';
import type { ListController } from './use-list-state';

/** Column header button: sorts on the server (ascending → descending → off), state in the URL. */
export function SortableHeader<S extends string>({
  list,
  columnId,
  align,
  children,
}: {
  list: ListController<S>;
  columnId: S;
  align: 'start' | 'end' | undefined;
  children: ReactNode;
}) {
  const sorted = list.state.sort === columnId ? list.state.dir : null;
  const Icon = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown;

  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(align === 'end' && 'ml-auto flex')}
      onClick={() => {
        list.update(nextSort(list.state, columnId));
      }}
    >
      {children}
      <Icon className={cn(sorted === null && 'text-muted-foreground')} />
    </Button>
  );
}
