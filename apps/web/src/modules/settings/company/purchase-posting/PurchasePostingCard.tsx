import type { PurchasePosting } from '@erp/shared';
import { usePurchasePosting } from '@/modules/purchase/use-purchase-posting';
import { PostingSettingsCard, type PostingSetting } from '../PostingSettingsCard';
import { useUpdatePurchasePosting } from './purchase-posting.api';

const SETTINGS: readonly PostingSetting<keyof PurchasePosting>[] = [
  {
    name: 'purchaseOrderPostingRequired',
    label: 'Post purchase orders before using them',
    description:
      'On: a purchase order is saved as a draft and gets its number when it is posted. Off: saving it gives it its number and marks it sent at once; it can be edited until a goods receipt or purchase bill uses it.',
  },
  {
    name: 'goodsReceiptPostingRequired',
    label: 'Post goods receipts before using them',
    description:
      'On: a goods receipt is saved as a draft; stock is added when it is posted. Off: saving it adds the stock and gives it its number at once. It can then only be cancelled, not edited.',
  },
  {
    name: 'purchaseBillPostingRequired',
    label: 'Post purchase bills before using them',
    description:
      'On: a purchase bill is saved as a draft and counts as payable when it is posted. Off: saving it gives it its number and makes it payable at once. It can then only be cancelled, not edited.',
  },
  {
    name: 'purchaseReturnPostingRequired',
    label: 'Post purchase returns before using them',
    description:
      'On: a purchase return is saved as a draft; stock goes out when it is posted. Off: saving it takes the stock out and gives it its number at once. It can then only be cancelled, not edited.',
  },
];

/** Company settings → Purchase: posting of orders, goods receipts, bills and returns. */
export function PurchasePostingCard() {
  return (
    <PostingSettingsCard
      title="Purchase"
      description="Whether purchase documents are posted in a separate step. A change applies to the next save; documents already saved stay as they are."
      settings={SETTINGS}
      saved={usePurchasePosting()}
      save={useUpdatePurchasePosting()}
    />
  );
}
