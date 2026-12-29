/**
 * GST of a subscription payment (owner 2026-12-29: 18% on top, always). The price rules
 * (platform-common/payment-plan.ts) stay WITHOUT GST; this file adds it to a price (quote) or works
 * it back out of the money received (record), for the parties of this invoice.
 */
import {
  addSubscriptionGst,
  splitSubscriptionGst,
  SUBSCRIPTION_GST_RATE,
  type SubscriptionGstAmounts,
} from '@erp/shared';
import { loadInvoiceCustomer, loadSellerSettings } from '../../../core/billing/invoice-parties.js';
import { AppError } from '../../../core/http/app-error.js';
import type { Db, Tx } from '../../../db/client.js';
import type { InvoiceParties } from '../../../db/schema/index.js';

export const SELLER_SETTINGS_REQUIRED = 'Save the GST billing details first (Billing settings).';

export interface PaymentInvoiceParties {
  /** The snapshot stored on the payment. */
  parties: InvoiceParties;
  sellerStateCode: string;
}

/** Seller and customer as they are now; refused while the seller's GST details are not saved. */
export async function loadPaymentParties(
  q: Db | Tx,
  companyId: string,
): Promise<PaymentInvoiceParties> {
  const seller = await loadSellerSettings(q);
  if (!seller) throw new AppError('payments_not_configured', SELLER_SETTINGS_REQUIRED);
  const customer = await loadInvoiceCustomer(q, companyId);
  return {
    sellerStateCode: seller.stateCode,
    parties: {
      seller: {
        name: seller.legalName,
        gstin: seller.gstin,
        address: seller.address,
        city: seller.city,
        stateCode: seller.stateCode,
        pincode: seller.pincode,
        email: seller.email,
      },
      customer,
      sacCode: seller.sacCode,
    },
  };
}

/** GST on top of a price from the payment rules. */
export function gstOnPrice(price: string, invoice: PaymentInvoiceParties): SubscriptionGstAmounts {
  return addSubscriptionGst(price, invoice.sellerStateCode, invoice.parties.customer.stateCode);
}

/** The GST columns of a payment of `amount` (the money received, GST included). */
export function gstColumns(amount: string, invoice: PaymentInvoiceParties) {
  const split = splitSubscriptionGst(
    amount,
    invoice.sellerStateCode,
    invoice.parties.customer.stateCode,
  );
  return {
    gstRate: String(SUBSCRIPTION_GST_RATE),
    taxableAmount: split.taxableAmount,
    cgstAmount: split.cgstAmount,
    sgstAmount: split.sgstAmount,
    igstAmount: split.igstAmount,
    invoiceParties: invoice.parties,
  };
}
