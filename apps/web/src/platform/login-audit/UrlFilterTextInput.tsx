import { useEffect, useEffectEvent, useState } from 'react';
import { Input } from '@/components/ui/input';
import { useDebouncedValue } from '@/core/hooks/use-debounced-value';

const DELAY_MS = 300;

/**
 * A free-text filter kept in the URL (user / email search, IP). Like the DataTable search box:
 * typing updates the URL after a short pause (the server filters), and a URL change from elsewhere
 * (Back, a click on a row's user) updates the box.
 */
export function UrlFilterTextInput({
  value,
  label,
  placeholder,
  maxLength,
  onChange,
}: {
  /** The value in the URL ('' = not filtered). */
  value: string;
  /** Accessible name. */
  label: string;
  placeholder: string;
  maxLength: number;
  /** Called with the trimmed text ('' clears the filter). */
  onChange: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  const [seenValue, setSeenValue] = useState(value);
  // The URL changed without typing here: show it. Adjusted during render, so the box never shows
  // a stale value for a frame.
  if (value !== seenValue) {
    setSeenValue(value);
    if (value !== text.trim()) setText(value);
  }

  const debounced = useDebouncedValue(text, DELAY_MS);
  const push = useEffectEvent((next: string) => {
    if (next !== value) onChange(next);
  });
  useEffect(() => {
    push(debounced.trim());
  }, [debounced]);

  return (
    <Input
      type="search"
      className="w-auto"
      aria-label={label}
      placeholder={placeholder}
      value={text}
      maxLength={maxLength}
      onChange={(event) => {
        setText(event.target.value);
      }}
    />
  );
}
