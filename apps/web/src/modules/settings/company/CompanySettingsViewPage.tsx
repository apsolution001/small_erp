import { DOCUMENT_TYPES, documentTypeSchema, INDIAN_STATES } from '@erp/shared';
import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { recordOptions } from '@/core/forms/select-options';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { Can } from '@/core/permissions/Can';
import { companySettingsPaths, useCompanySettings } from './company.api';
import { CompanyLogo } from './CompanyLogo';
import { exampleDocumentNumber } from './document-number-example';
import { EmailAlertsCard } from './email-alerts/EmailAlertsCard';
import { CrmSettingsCard } from './lead-stages/CrmSettingsCard';
import { PurchasePostingCard } from './purchase-posting/PurchasePostingCard';
import { SalesPostingCard } from './sales-posting/SalesPostingCard';

const STATE_OPTIONS = recordOptions(INDIAN_STATES, { withKey: true });

/** `27` → `27 — Maharashtra` (the same text as the form's dropdown); an unknown code as it is. */
function stateLabel(code: string | null): string | null {
  if (code === null) return null;
  return STATE_OPTIONS.find((option) => option.value === code)?.label ?? code;
}

/**
 * `/settings/company`: the company's logo, details, document number prefixes, CRM lead stages and
 * sales and purchase posting settings and email alerts; Edit, Upload logo and Remove logo per
 * permission. The lead stages, the posting settings and the alerts are edited in their own cards (`lead-stages/CrmSettingsCard.tsx`,
 * `sales-posting/SalesPostingCard.tsx`, `purchase-posting/PurchasePostingCard.tsx`,
 * `email-alerts/EmailAlertsCard.tsx`), not in the company form.
 */
export function CompanySettingsViewPage() {
  const query = useCompanySettings();
  // The example numbers use the month the page was opened in.
  const [today] = useState(() => new Date());

  if (query.data === undefined) {
    return <PageQueryState query={query} backTo="/" backLabel="Dashboard" />;
  }
  const company = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title="Company settings"
        description={company.name}
        actions={
          <Can permission="masters.company.edit">
            <Button asChild>
              <Link to={companySettingsPaths.edit}>
                <Pencil />
                Edit
              </Link>
            </Button>
          </Can>
        }
      />
      <Card>
        <CardHeader>
          <CardTitle>Company</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Logo">
              <CompanyLogo company={company} />
            </DetailItem>
            <DetailItem label="Name">{company.name}</DetailItem>
            <DetailItem label="GSTIN">{company.gstin}</DetailItem>
            <DetailItem label="PAN">{company.pan}</DetailItem>
            <DetailItem label="TAN">{company.tan}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(company.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Address</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Address">{company.address}</DetailItem>
            <DetailItem label="City">{company.city}</DetailItem>
            <DetailItem label="State">{stateLabel(company.stateCode)}</DetailItem>
            <DetailItem label="Pincode">{company.pincode}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Contact</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Phone">{company.phone}</DetailItem>
            <DetailItem label="Email">{company.email}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Document numbers</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Document</TableHead>
                <TableHead>Prefix</TableHead>
                <TableHead>Example</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {documentTypeSchema.options.map((type) => {
                const prefix = company.documentPrefixes[type];
                return (
                  <TableRow key={type}>
                    <TableCell>{DOCUMENT_TYPES[type].label}</TableCell>
                    <TableCell>{prefix}</TableCell>
                    <TableCell className="font-mono">
                      {exampleDocumentNumber(prefix, today)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <CrmSettingsCard />
      <SalesPostingCard />
      <PurchasePostingCard />
      <EmailAlertsCard />
    </div>
  );
}
