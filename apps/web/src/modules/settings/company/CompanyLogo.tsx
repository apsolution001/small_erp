import type { CompanySettings } from '@erp/shared';
import { ImageOff, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { Can } from '@/core/permissions/Can';
import {
  companyLogoUrl,
  LOGO_ACCEPT,
  logoUploadError,
  useUploadCompanyLogo,
} from './company-logo.api';
import { CompanyLogoRemoveButton } from './CompanyLogoRemoveButton';

/** The logo image, or a placeholder when there is none or it cannot be loaded. */
export function CompanyLogoImage({ company }: { company: CompanySettings }) {
  const url = companyLogoUrl(company.logoUpdatedAt);
  // Remember which URL failed, so a new upload (a new URL) is tried again.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  if (url === null || url === brokenUrl) {
    return (
      <div className="flex size-24 flex-col items-center justify-center gap-1 rounded-md border text-sm text-muted-foreground">
        <ImageOff aria-hidden="true" />
        No logo
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={`${company.name} logo`}
      className="size-24 rounded-md border object-contain"
      onError={() => {
        setBrokenUrl(url);
      }}
    />
  );
}

/** "Upload logo" (file picker) with the server's error under it. */
function CompanyLogoUploadButton() {
  const upload = useUploadCompanyLogo();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Clear the picker, so choosing the same file again (after fixing it) uploads again.
    event.target.value = '';
    if (file === undefined) return;
    setError(null);
    upload.mutate(file, {
      onError: (caught) => {
        setError(logoUploadError(caught));
      },
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={input}
        id="company-logo-file"
        type="file"
        accept={LOGO_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onChange}
      />
      <Button
        type="button"
        variant="outline"
        disabled={upload.isPending}
        aria-describedby={error === null ? undefined : 'company-logo-error'}
        onClick={() => input.current?.click()}
      >
        <Upload />
        {upload.isPending ? 'Uploading…' : 'Upload logo'}
      </Button>
      {error !== null && error !== '' && <FieldError id="company-logo-error">{error}</FieldError>}
    </div>
  );
}

/**
 * The Company card's logo: the image for everyone who may view the settings; "Upload logo" and
 * "Remove logo" for users with `masters.company.edit` (the API checks it again).
 */
export function CompanyLogo({ company }: { company: CompanySettings }) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      <CompanyLogoImage company={company} />
      <Can permission="masters.company.edit">
        <div className="flex flex-col gap-2">
          <CompanyLogoUploadButton />
          {company.logoUpdatedAt !== null && <CompanyLogoRemoveButton />}
          <p className="text-sm text-muted-foreground">PNG, JPEG or WebP, up to 1 MB.</p>
        </div>
      </Can>
    </div>
  );
}
