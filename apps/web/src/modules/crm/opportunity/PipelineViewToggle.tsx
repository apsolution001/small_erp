import { Kanban, List } from 'lucide-react';
import { Link } from 'react-router';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { opportunityPaths } from './opportunity.api';

export type PipelineView = 'list' | 'board';

/** List | Board switch at the top of both views; the owner filter carries over. */
export function PipelineViewToggle({
  view,
  ownerId,
}: {
  view: PipelineView;
  ownerId: string | null;
}) {
  return (
    <Tabs value={view}>
      <TabsList aria-label="View">
        <TabsTrigger value="list" asChild>
          <Link to={opportunityPaths.listFor(ownerId)}>
            <List />
            List
          </Link>
        </TabsTrigger>
        <TabsTrigger value="board" asChild>
          <Link to={opportunityPaths.boardFor(ownerId)}>
            <Kanban />
            Board
          </Link>
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
