import { Search } from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { useDebouncedValue } from '@/core/hooks/use-debounced-value';

const SEARCH_DELAY_MS = 300;

/**
 * Search box of a list. Typing updates the URL after a short pause (the server searches);
 * a URL change from elsewhere (Back button, a link) updates the box.
 */
export function DataTableSearch({
  value,
  placeholder,
  onSearch,
}: {
  /** The search in the URL. */
  value: string;
  placeholder: string;
  onSearch: (q: string) => void;
}) {
  const [text, setText] = useState(value);
  const [seenValue, setSeenValue] = useState(value);
  // The URL changed without typing here (Back, a link): show it. Adjusted during render, so the
  // box never shows a stale search for a frame.
  if (value !== seenValue) {
    setSeenValue(value);
    if (value !== text.trim()) setText(value);
  }

  const debounced = useDebouncedValue(text, SEARCH_DELAY_MS);
  const pushSearch = useEffectEvent((q: string) => {
    if (q !== value) onSearch(q);
  });
  useEffect(() => {
    pushSearch(debounced.trim());
  }, [debounced]);

  return (
    <InputGroup className="max-w-xs">
      <InputGroupInput
        type="search"
        aria-label="Search"
        placeholder={placeholder}
        value={text}
        maxLength={100}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
    </InputGroup>
  );
}
