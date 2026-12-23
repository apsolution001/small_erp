import { Kanban, List } from 'lucide-react';
import { Link } from 'react-router';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { leadPaths } from './lead.api';

export type LeadView = 'list' | 'board';

/** List | Board switch at the top of the Leads page; the assignee filter carries over. */
export function LeadViewToggle({
  view,
  assignedToId,
}: {
  view: LeadView;
  assignedToId: string | null;
}) {
  return (
    <Tabs value={view}>
      <TabsList aria-label="View">
        <TabsTrigger value="list" asChild>
          <Link to={leadPaths.listFor(assignedToId)}>
            <List />
            List
          </Link>
        </TabsTrigger>
        <TabsTrigger value="board" asChild>
          <Link to={leadPaths.boardFor(assignedToId)}>
            <Kanban />
            Board
          </Link>
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
