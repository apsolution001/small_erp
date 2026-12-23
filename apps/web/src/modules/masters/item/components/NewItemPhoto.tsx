import { ImageOff, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  IMAGE_ACCEPT,
  IMAGE_RULE_HINT,
  imageFileProblem,
} from '@/components/image-upload/image-upload';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';

export interface ChosenPhoto {
  readonly file: File;
  /** An object URL of the file, for the preview. */
  readonly previewUrl: string;
}

/**
 * The photo of an item that is not saved yet: chosen and previewed here, sent by the form right
 * after the item is created (the photo needs the item's id).
 */
export function NewItemPhoto({
  photo,
  onChange,
}: {
  photo: ChosenPhoto | null;
  onChange: (photo: ChosenPhoto | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const previewUrl = photo?.previewUrl;

  // Frees the preview when another photo is chosen, it is removed, or the page closes.
  useEffect(() => {
    if (previewUrl === undefined) return;
    return () => {
      URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Clear the picker, so the same file can be chosen again.
    event.target.value = '';
    if (file === undefined) return;
    const problem = imageFileProblem(file);
    setError(problem);
    if (problem === null) onChange({ file, previewUrl: URL.createObjectURL(file) });
  };

  return (
    <div className="flex flex-wrap items-start gap-4">
      {photo === null ? (
        <div className="flex size-40 flex-col items-center justify-center gap-1 rounded-md border text-sm text-muted-foreground">
          <ImageOff aria-hidden="true" />
          No photo
        </div>
      ) : (
        <img
          src={photo.previewUrl}
          alt="Chosen item"
          className="size-40 rounded-md border object-contain"
        />
      )}
      <div className="flex flex-col gap-2">
        <input
          ref={input}
          id="new-item-photo-file"
          type="file"
          accept={IMAGE_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={choose}
        />
        <Button
          type="button"
          variant="outline"
          aria-describedby={error === null ? undefined : 'new-item-photo-error'}
          onClick={() => input.current?.click()}
        >
          <Upload />
          {photo === null ? 'Upload photo' : 'Change photo'}
        </Button>
        {photo !== null && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError(null);
              onChange(null);
            }}
          >
            Remove photo
          </Button>
        )}
        {error !== null && <FieldError id="new-item-photo-error">{error}</FieldError>}
        <p className="text-sm text-muted-foreground">{IMAGE_RULE_HINT}</p>
      </div>
    </div>
  );
}
