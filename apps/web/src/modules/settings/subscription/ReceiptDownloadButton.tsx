import { FileDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { useReceiptDownload } from './subscription.api';

/**
 * "Invoice" (a payment with GST) or "Receipt" in a row of the payment history: downloads the PDF
 * (`SUB-MMYY-NNNN.pdf`; a cancelled payment's receipt is watermarked). A failure (503 while
 * printing is busy) is shown under the button instead of being lost. Small (`size="sm"`) because
 * it sits in table rows. The page itself needs `masters.company.view`, as does the API route.
 */
export function ReceiptDownloadButton({
  paymentId,
  number,
  label = 'Receipt',
}: {
  paymentId: string;
  number: string;
  label?: 'Invoice' | 'Receipt';
}) {
  const download = useReceiptDownload(paymentId, number);

  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={download.isPending}
        aria-label={`Download ${label.toLowerCase()} ${number}`}
        onClick={() => {
          download.mutate();
        }}
      >
        <FileDown />
        {download.isPending ? 'Preparing…' : label}
      </Button>
      <FormAlert
        message={download.isError ? serverFormErrors(download.error, { fields: [] }).form : null}
      />
    </div>
  );
}
