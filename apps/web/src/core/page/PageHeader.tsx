import type { ReactNode } from 'react';

/**
 * Top of every List / Form / View page: title, optional description and badges, and the page's
 * actions on the right (New, Export, Edit, Deactivate …, each wrapped in `<Can>`).
 */
export function PageHeader({
  title,
  description,
  badges,
  actions,
}: {
  title: string;
  description?: ReactNode;
  /** Next to the title, e.g. `<ActiveBadge isActive={false} />`. */
  badges?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h1 className="font-heading text-2xl font-semibold">{title}</h1>
          {badges}
        </div>
        {description !== undefined && <p className="text-muted-foreground">{description}</p>}
      </div>
      {actions !== undefined && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
