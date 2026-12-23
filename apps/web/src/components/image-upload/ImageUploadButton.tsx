import type { UseMutationResult } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { IMAGE_ACCEPT, imageUploadError } from './image-upload';

/** "Upload …" (file picker) with the server's error under it. */
export function ImageUploadButton<TSaved>({
  id,
  label,
  field,
  upload,
}: {
  /** Prefix of the element ids, unique on the page, e.g. `company-logo`. */
  id: string;
  label: string;
  /** The multipart field, which is also the server's error path. */
  field: string;
  upload: UseMutationResult<TSaved, Error, File>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = `${id}-error`;

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Clear the picker, so choosing the same file again (after fixing it) uploads again.
    event.target.value = '';
    if (file === undefined) return;
    setError(null);
    upload.mutate(file, {
      onError: (caught) => {
        setError(imageUploadError(caught, field));
      },
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={input}
        id={`${id}-file`}
        type="file"
        accept={IMAGE_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onChange}
      />
      <Button
        type="button"
        variant="outline"
        disabled={upload.isPending}
        aria-describedby={error === null ? undefined : errorId}
        onClick={() => input.current?.click()}
      >
        <Upload />
        {upload.isPending ? 'Uploading…' : label}
      </Button>
      {error !== null && error !== '' && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}
