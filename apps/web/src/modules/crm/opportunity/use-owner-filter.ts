import { useSearchParams } from 'react-router';
import { readOwnerParam, withOwnerParam } from './opportunity.api';

/** The `?ownerId=` filter of the current URL (list and board) and its setter. */
export function useOwnerFilter(): [string | null, (ownerId: string | null) => void] {
  const [params, setParams] = useSearchParams();
  return [
    readOwnerParam(params),
    (ownerId) => {
      setParams((current) => withOwnerParam(current, ownerId));
    },
  ];
}
