import { useMutation } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { saveFile } from '@/core/api/save-file';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { platformApi } from '../platform.api';

/**
 * Downloads the PDF receipt of one subscription payment (`SUB-MMYY-NNNN.pdf`). A failure (503
 * while printing is busy) is shown under the button instead of being lost. Small (`size="sm"`)
 * because it sits in table rows.
 */
export function ReceiptPdfButton({ paymentId, number }: { paymentId: string; number: string }) {
  const download = useMutation({
    mutationFn: async () => {
      saveFile(await platformApi.receiptPdf(paymentId, `${number}.pdf`));
    },
  });

  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={download.isPending}
        aria-label={`Download receipt ${number}`}
        onClick={(event) => {
          // Rows of the payments list open on click; the button must not do that too.
          event.stopPropagation();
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
