import type { SalesPosting } from '@erp/shared';
import { useSalesPosting } from '@/modules/sales/use-sales-posting';
import { PostingSettingsCard, type PostingSetting } from '../PostingSettingsCard';
import { useUpdateSalesPosting } from './sales-posting.api';

const SETTINGS: readonly PostingSetting<keyof SalesPosting>[] = [
  {
    name: 'quotationPostingRequired',
    label: 'Post quotations before using them',
    description:
      'On: a quotation is saved as a draft and gets its number when it is posted. Off: saving it gives it its number and marks it sent at once; it can be edited until a sales order uses it.',
  },
  {
    name: 'salesOrderPostingRequired',
    label: 'Post sales orders before using them',
    description:
      'On: a sales order is saved as a draft and gets its number when it is posted. Off: saving it gives it its number and marks it confirmed at once; it can be edited until a delivery challan or sales invoice uses it.',
  },
];

/** Company settings → Sales: posting of quotations and sales orders. */
export function SalesPostingCard() {
  return (
    <PostingSettingsCard
      title="Sales"
      description="Whether quotations and sales orders are posted in a separate step. A change applies to the next save; documents already saved stay as they are."
      settings={SETTINGS}
      saved={useSalesPosting()}
      save={useUpdateSalesPosting()}
    />
  );
}
