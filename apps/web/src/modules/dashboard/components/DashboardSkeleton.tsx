import { Skeleton } from '@/components/ui/skeleton';
import { widgetHeightPx } from '../dashboard-grid';

const CARD_HEIGHT = { height: widgetHeightPx(4) };

/** While the dashboard code or the layout loads: a row of card placeholders. */
export function DashboardSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
      <Skeleton style={CARD_HEIGHT} />
      <Skeleton style={CARD_HEIGHT} />
      <Skeleton style={CARD_HEIGHT} />
      <Skeleton style={CARD_HEIGHT} />
    </div>
  );
}
