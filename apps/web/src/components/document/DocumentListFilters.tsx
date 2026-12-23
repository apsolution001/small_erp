import { Input } from '@/components/ui/input';
import type { ListController } from '@/components/data-table/use-list-state';
import { recordOptions } from '@/core/forms/select-options';
import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import { SearchableSelect } from '@/core/options/SearchableSelect';
import type { OptionsSource } from '@/core/options/options';
import type { UrlFilters } from './use-document-list';

/** The dropdown's value for "no filter" (never sent to the API). */
const ALL = 'all';

/**
 * Filter controls of a document list, passed to `DataTable`'s `filters` (with `hideStatusFilter`):
 *
 *   filters={<>
 *     <DocumentStatusFilter list={list} labels={PURCHASE_ORDER_STATUSES} />
 *     <UrlFilterCombobox urlFilters={urlFilters} name="supplierId" source={supplierApi.options}
 *       placeholder="All suppliers" />
 *     <DateRangeFilter urlFilters={urlFilters} />
 *   </>}
 */

/** The document status (`?status=DRAFT`), options from the shared labels. */
export function DocumentStatusFilter<S extends string>({
  list,
  labels,
}: {
  list: ListController<S>;
  labels: Readonly<Record<string, string>>;
}) {
  return (
    <SearchableSelect
      aria-label="Status"
      width="fit"
      options={[{ value: ALL, label: 'All statuses' }, ...recordOptions(labels)]}
      value={list.state.filters.status ?? ALL}
      onChange={(value) => {
        list.update({ filters: { status: value === ALL ? null : value } });
      }}
    />
  );
}

/** A master filter (supplier, warehouse …) searched on the server, kept in the URL. */
export function UrlFilterCombobox<K extends string>({
  urlFilters,
  name,
  source,
  placeholder,
}: {
  urlFilters: UrlFilters<K>;
  name: K;
  source: OptionsSource;
  /** Shown when not filtered, e.g. "All suppliers". */
  placeholder: string;
}) {
  return (
    <div>
      <OptionsCombobox
        source={source}
        value={urlFilters.values[name] ?? null}
        placeholder={placeholder}
        clearable
        onChange={(id) => {
          urlFilters.set({ [name]: id } as Partial<Record<K, string | null>>);
        }}
      />
    </div>
  );
}

/** Document date from / to (`?dateFrom=2026-12-01&dateTo=2026-12-31`), both optional. */
export function DateRangeFilter({ urlFilters }: { urlFilters: UrlFilters<'dateFrom' | 'dateTo'> }) {
  return (
    <>
      <Input
        type="date"
        className="w-auto"
        aria-label="From date"
        value={urlFilters.values.dateFrom ?? ''}
        onChange={(event) => {
          urlFilters.set({ dateFrom: event.target.value });
        }}
      />
      <Input
        type="date"
        className="w-auto"
        aria-label="To date"
        value={urlFilters.values.dateTo ?? ''}
        onChange={(event) => {
          urlFilters.set({ dateTo: event.target.value });
        }}
      />
    </>
  );
}
