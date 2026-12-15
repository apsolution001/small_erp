import type { CardWidgetData } from '@erp/shared';
import { formatWidgetValue } from '../widget-format';

/** `card` kind: the main figure, then up to 4 labelled figures. */
export function CardWidgetBody({ data }: { data: CardWidgetData }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="font-heading text-2xl font-semibold tabular-nums">
        {formatWidgetValue(data.value, data.unit)}
      </div>
      {data.details.length > 0 && (
        <dl className="flex flex-col gap-1">
          {data.details.map((detail) => (
            <div key={detail.label} className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">{detail.label}</dt>
              <dd className="tabular-nums">{formatWidgetValue(detail.value, detail.unit)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
