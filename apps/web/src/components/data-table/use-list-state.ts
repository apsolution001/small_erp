import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import {
  applyListChange,
  parseListState,
  writeListState,
  type ListChange,
  type ListConfig,
  type ListState,
} from './list-state';

export interface ListController<S extends string = string> {
  readonly config: ListConfig<S>;
  readonly state: ListState<S>;
  /** Changes the list state in the URL. `replace` (typing in search) adds no history entry. */
  readonly update: (change: ListChange<S>, options?: { replace?: boolean }) => void;
}

/**
 * The list state of the current page, read from and written to the URL. `config` must be a
 * module-level constant (it is a dependency of the returned callbacks):
 *
 *   const UOM_LIST: ListConfig<'code' | 'name'> = { sortable: ['code', 'name'] };
 *   const list = useListState(UOM_LIST);
 *   const query = uomApi.useList(toListQuery(list.state));
 */
export function useListState<S extends string>(config: ListConfig<S>): ListController<S> {
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseListState(params, config), [params, config]);

  const update = useCallback(
    (change: ListChange<S>, options: { replace?: boolean } = {}) => {
      setParams(
        (current) =>
          writeListState(applyListChange(parseListState(current, config), change), config, current),
        { replace: options.replace ?? false },
      );
    },
    [setParams, config],
  );

  return useMemo(() => ({ config, state, update }), [config, state, update]);
}
