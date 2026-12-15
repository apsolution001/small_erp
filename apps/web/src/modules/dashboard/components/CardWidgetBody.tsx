import type { CardWidgetData } from '@erp/shared';
import { formatWidgetValue } from '../widget-format';

/** `card` kind: the main figure, then up to 5 labelled figures (each with an optional suffix). */
export function CardWidgetBody({ data }: { data: CardWidgetData }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="font-heading text-2xl font-semibold tabular-nums">
        {formatWidgetValue(data.value, data.unit)}
      </div>
      {data.details.length > 0 && (
        <dl className="flex flex-col gap-1">
          {data.details.map((detail, index) => (
            // Labels may repeat (the same item name in two UOMs); the list is fixed per answer.
            <div key={index} className="flex items-center justify-between gap-2">
              <dt className="truncate text-muted-foreground">{detail.label}</dt>
              <dd className="shrink-0 tabular-nums">
                {formatWidgetValue(detail.value, detail.unit)}
                {detail.suffix !== undefined && ` ${detail.suffix}`}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
