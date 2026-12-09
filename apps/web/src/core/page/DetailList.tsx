import type { ReactNode } from 'react';

/** The read-only fields of a View page, label above value, two columns on wide screens. */
export function DetailList({ children }: { children: ReactNode }) {
  return <dl className="grid gap-4 sm:grid-cols-2">{children}</dl>;
}

/** One label + value of a `DetailList`. An empty value shows "—". */
export function DetailItem({ label, children }: { label: string; children: ReactNode }) {
  const empty = children === null || children === undefined || children === '';
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>{empty ? '—' : children}</dd>
    </div>
  );
}
