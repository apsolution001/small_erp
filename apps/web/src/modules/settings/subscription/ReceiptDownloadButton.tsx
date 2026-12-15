import { FileDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { useReceiptDownload } from './subscription.api';

/**
 * "Receipt" in a row of the payment history: downloads the payment's PDF receipt
 * (`SUB-MMYY-NNNN.pdf`; a cancelled payment's receipt is watermarked). A failure (503 while
 * printing is busy) is shown under the button instead of being lost. Small (`size="sm"`) because
 * it sits in table rows. The page itself needs `masters.company.view`, as does the API route.
 */
export function ReceiptDownloadButton({
  paymentId,
  number,
}: {
  paymentId: string;
  number: string;
}) {
  const download = useReceiptDownload(paymentId, number);

  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={download.isPending}
        aria-label={`Download receipt ${number}`}
        onClick={() => {
          download.mutate();
        }}
      >
        <FileDown />
        {download.isPending ? 'Preparing…' : 'Receipt'}
      </Button>
      <FormAlert
        message={download.isError ? serverFormErrors(download.error, { fields: [] }).form : null}
      />
    </div>
  );
}
