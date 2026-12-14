import { useCallback, useMemo, useState } from 'react';
import { applyListChange, defaultListState, type ListChange, type ListConfig } from './list-state';
import type { ListController } from './use-list-state';

/**
 * The list state of a DataTable whose rows are already in the browser (an import's error list in
 * a dialog), kept in React state instead of the URL, so it never touches the page's own list
 * state. Same `ListController` as `useListState`, so the shared DataTable works unchanged.
 * `config` must be a module-level constant.
 */
export function useLocalListState<S extends string>(config: ListConfig<S>): ListController<S> {
  const [state, setState] = useState(() => defaultListState<S>());
  const update = useCallback((change: ListChange<S>) => {
    setState((current) => applyListChange(current, change));
  }, []);
  return useMemo(() => ({ config, state, update }), [config, state, update]);
}
