import type { ChartWidgetData } from '@erp/shared';
import { Bar, BarChart, CartesianGrid, XAxis } from 'recharts';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { chartNumber, formatWidgetValue, isZero } from '../widget-format';

const CONFIG = {
  value: { label: 'Total', color: 'var(--chart-2)' },
} satisfies ChartConfig;

interface Point {
  label: string;
  value: number;
  text: string;
}

/** `chart` kind: one bar series (shadcn ChartContainer + Recharts, theme colours). */
export function ChartWidgetBody({ data }: { data: ChartWidgetData }) {
  if (data.points.every((point) => isZero(point.value))) {
    return <p className="text-muted-foreground">Nothing in this period yet.</p>;
  }
  const points: Point[] = data.points.map((point) => ({
    label: point.label,
    value: chartNumber(point.value),
    text: formatWidgetValue(point.value, data.unit),
  }));
  return (
    <ChartContainer config={CONFIG} className="aspect-auto h-full w-full">
      <BarChart accessibilityLayer data={points}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickFormatter={(label: string) => label.slice(0, 3)}
        />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              formatter={(_value, _name, item) => (item.payload as Point).text}
            />
          }
        />
        <Bar dataKey="value" fill="var(--color-value)" radius={4} />
      </BarChart>
    </ChartContainer>
  );
}
