import type { SessionCompany } from '@erp/shared';
import { useState } from 'react';
import { companyLogoUrl } from '@/modules/settings/company/company-logo.api';

/**
 * The square at the top of the sidebar: the company's logo, or the "SE" mark when the company has
 * no logo or the image cannot be loaded. The URL changes with every upload (`?v=`), so a new logo
 * shows as soon as the session is refreshed.
 */
export function SidebarCompanyMark({ company }: { company: SessionCompany }) {
  const url = companyLogoUrl(company.logoUpdatedAt);
  // Remember which URL failed, so a new upload (a new URL) is tried again.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  if (url === null || url === brokenUrl) {
    return (
      <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary font-heading text-sm font-semibold text-sidebar-primary-foreground">
        SE
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={`${company.name} logo`}
      className="aspect-square size-8 rounded-lg bg-background object-contain"
      onError={() => {
        setBrokenUrl(url);
      }}
    />
  );
}
