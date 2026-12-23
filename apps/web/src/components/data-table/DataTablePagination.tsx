import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/core/options/SearchableSelect';
import { pageCount, PAGE_SIZE_OPTIONS } from './list-state';
import type { ListController } from './use-list-state';

const numberFormat = new Intl.NumberFormat('en-IN');

/** Total rows, rows per page (50 / 100 / 200), page X of Y and page buttons. */
export function DataTablePagination<S extends string>({
  list,
  total,
}: {
  list: ListController<S>;
  /** `undefined` while the first page loads. */
  total: number | undefined;
}) {
  const { page, pageSize } = list.state;
  const pages = pageCount(total ?? 0, pageSize);
  const goTo = (target: number) => {
    list.update({ page: target });
  };
  const known = total !== undefined;

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
      <span className="text-muted-foreground">
        {known ? `${numberFormat.format(total)} ${total === 1 ? 'record' : 'records'}` : ' '}
      </span>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Label htmlFor="data-table-page-size">Rows per page</Label>
          <SearchableSelect
            id="data-table-page-size"
            size="sm"
            width="fit"
            options={PAGE_SIZE_OPTIONS.map((size) => ({
              value: String(size),
              label: String(size),
            }))}
            value={String(pageSize)}
            onChange={(value) => {
              list.update({ pageSize: Number(value) });
            }}
          />
        </div>
        <span>
          Page {page} of {known ? pages : '…'}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="First page"
            disabled={page <= 1}
            onClick={() => {
              goTo(1);
            }}
          >
            <ChevronsLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => {
              goTo(Math.min(page - 1, pages));
            }}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Next page"
            disabled={!known || page >= pages}
            onClick={() => {
              goTo(page + 1);
            }}
          >
            <ChevronRight />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Last page"
            disabled={!known || page >= pages}
            onClick={() => {
              goTo(pages);
            }}
          >
            <ChevronsRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
