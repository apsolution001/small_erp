import { ImageOff } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/core/lib/cn';

/** A record's stored image, or a placeholder when there is none or it cannot be loaded. */
export function StoredImage({
  url,
  alt,
  emptyText,
  className = 'size-24',
}: {
  /** From `versionedImageUrl`; `null` = no image. */
  url: string | null;
  alt: string;
  /** The placeholder's text, e.g. "No logo". */
  emptyText: string;
  /** The size of the square. */
  className?: string;
}) {
  // Remember which URL failed, so a new upload (a new URL) is tried again.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  if (url === null || url === brokenUrl) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center gap-1 rounded-md border text-sm text-muted-foreground',
          className,
        )}
      >
        <ImageOff aria-hidden="true" />
        {emptyText}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      className={cn('rounded-md border object-contain', className)}
      onError={() => {
        setBrokenUrl(url);
      }}
    />
  );
}
