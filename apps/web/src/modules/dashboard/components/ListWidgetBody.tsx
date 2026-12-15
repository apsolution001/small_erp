import type { ListWidgetData } from '@erp/shared';
import { Link } from 'react-router';
import { formatWidgetValue } from '../widget-format';

/** `list` kind: up to 20 rows (title, subtitle, value), each a link when `rowHref` is given. */
export function ListWidgetBody({
  data,
  rowHref,
}: {
  data: ListWidgetData;
  rowHref?: ((rowId: string) => string) | undefined;
}) {
  if (data.rows.length === 0) {
    return <p className="text-muted-foreground">Nothing to show.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {data.rows.map((row) => {
          const title = rowHref ? (
            <Link to={rowHref(row.id)} className="font-medium hover:underline">
              {row.title}
            </Link>
          ) : (
            <span className="font-medium">{row.title}</span>
          );
          return (
            <li key={row.id} className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col">
                {title}
                {row.subtitle !== null && (
                  <span className="truncate text-muted-foreground">{row.subtitle}</span>
                )}
              </div>
              {row.value !== null && (
                <span className="tabular-nums">{formatWidgetValue(row.value, data.unit)}</span>
              )}
            </li>
          );
        })}
      </ul>
      {data.total > data.rows.length && (
        <p className="text-muted-foreground">
          Showing {data.rows.length} of {data.total}
        </p>
      )}
    </div>
  );
}
