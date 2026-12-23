import type { CompanySettings } from '@erp/shared';
import { IMAGE_RULE_HINT } from '@/components/image-upload/image-upload';
import { ImageRemoveButton } from '@/components/image-upload/ImageRemoveButton';
import { ImageUploadButton } from '@/components/image-upload/ImageUploadButton';
import { StoredImage } from '@/components/image-upload/StoredImage';
import { Can } from '@/core/permissions/Can';
import {
  companyLogoUrl,
  LOGO_FIELD,
  useRemoveCompanyLogo,
  useUploadCompanyLogo,
} from './company-logo.api';

/**
 * The Company card's logo: the image for everyone who may view the settings; "Upload logo" and
 * "Remove logo" for users with `masters.company.edit` (the API checks it again).
 */
export function CompanyLogo({ company }: { company: CompanySettings }) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      <StoredImage
        url={companyLogoUrl(company.logoUpdatedAt)}
        alt={`${company.name} logo`}
        emptyText="No logo"
      />
      <Can permission="masters.company.edit">
        <CompanyLogoActions hasLogo={company.logoUpdatedAt !== null} />
      </Can>
    </div>
  );
}

function CompanyLogoActions({ hasLogo }: { hasLogo: boolean }) {
  const upload = useUploadCompanyLogo();
  const remove = useRemoveCompanyLogo();
  return (
    <div className="flex flex-col gap-2">
      <ImageUploadButton id="company-logo" label="Upload logo" field={LOGO_FIELD} upload={upload} />
      {hasLogo && (
        <ImageRemoveButton
          label="Remove logo"
          title="Remove the company logo?"
          description="The logo will no longer show in the app or on new documents. You can upload a logo again at any time."
          remove={remove}
        />
      )}
      <p className="text-sm text-muted-foreground">{IMAGE_RULE_HINT}</p>
    </div>
  );
}
