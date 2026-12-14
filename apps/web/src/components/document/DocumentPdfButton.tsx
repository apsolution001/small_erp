import type { PermissionKey } from '@erp/shared';
import { useMutation } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { Can } from '@/core/permissions/Can';

export interface DocumentPdfButtonProps {
  /** API path of the document's PDF below `/api`, e.g. `/purchase/orders/<id>/pdf`. */
  readonly path: string;
  /** Saved file name when the server sends none, e.g. `POR-1226-0001.pdf`. */
  readonly fileName: string;
  /** The print permission, e.g. `purchase.order.print`. */
  readonly permission: PermissionKey;
}

/**
 * "Print / Download PDF" on a document's View page: downloads the server-rendered A4 PDF (company
 * logo, GST totals, amount in words) for the user to open, print or send. Hidden without the
 * print permission; the API checks it too. A failure (503 while printing is busy) is shown under
 * the button instead of being lost.
 *
 *   <DocumentPdfButton path={`/purchase/orders/${po.id}/pdf`}
 *     fileName={`${po.number ?? 'purchase-order-draft'}.pdf`} permission="purchase.order.print" />
 */
export function DocumentPdfButton({ path, fileName, permission }: DocumentPdfButtonProps) {
  const download = useMutation({
    mutationFn: async () => {
      saveFile(await api.download(path, fileName));
    },
  });

  return (
    <Can permission={permission}>
      <div className="flex flex-col items-end gap-2">
        <Button
          variant="outline"
          disabled={download.isPending}
          onClick={() => {
            download.mutate();
          }}
        >
          <Printer />
          {download.isPending ? 'Preparing PDF…' : 'Print / Download PDF'}
        </Button>
        <FormAlert
          message={download.isError ? serverFormErrors(download.error, { fields: [] }).form : null}
        />
      </div>
    </Can>
  );
}
