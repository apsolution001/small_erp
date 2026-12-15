import type { DashboardWidgetId } from '@erp/shared';
import { cn } from 'cn';
import { useMemo } from 'react';
import ReactGridLayout, { verticalCompactor, type Layout } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import '../dashboard-grid.css';
import {
  DRAG_CANCEL_CLASS,
  DRAG_HANDLE_CLASS,
  GRID_CONFIG,
  readingOrder,
  toGridLayout,
  widgetHeightPx,
  type DashboardItems,
} from '../dashboard-grid';
import { WidgetFrame } from './WidgetFrame';

const RESIZE_HANDLES = ['se'] as const;

/**
 * The widgets on the page. Desktop: react-grid-layout, 12 columns, packed upwards (vertical
 * compaction); dragging (by the card header) and resizing only while `editing`. `stacked`: one
 * column in reading order, nothing to drag (mobile).
 */
export function DashboardGrid({
  items,
  width,
  stacked,
  editing,
  onLayoutChange,
  onRemove,
}: {
  items: DashboardItems;
  width: number;
  stacked: boolean;
  editing: boolean;
  onLayoutChange: (layout: Layout) => void;
  onRemove: (id: DashboardWidgetId) => void;
}) {
  const layout = useMemo(() => toGridLayout(items), [items]);

  if (stacked) {
    return (
      <div className="flex flex-col gap-4">
        {readingOrder(items).map((item) => (
          <div key={item.i} style={{ height: widgetHeightPx(item.h) }}>
            <WidgetFrame id={item.i} editing={false} onRemove={onRemove} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <ReactGridLayout
      className={cn('dashboard-grid', editing && 'dashboard-grid-editing')}
      width={width}
      layout={layout}
      gridConfig={GRID_CONFIG}
      dragConfig={{
        enabled: editing,
        handle: `.${DRAG_HANDLE_CLASS}`,
        cancel: `.${DRAG_CANCEL_CLASS}`,
      }}
      resizeConfig={{ enabled: editing, handles: [...RESIZE_HANDLES] }}
      compactor={verticalCompactor}
      onLayoutChange={onLayoutChange}
    >
      {items.map((item) => (
        <div key={item.i}>
          <WidgetFrame id={item.i} editing={editing} onRemove={onRemove} />
        </div>
      ))}
    </ReactGridLayout>
  );
}
