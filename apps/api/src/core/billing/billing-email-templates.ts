/**
 * The words of the billing emails: subject, HTML (every value escaped by `html```) and plain text.
 * Each email is a few paragraphs and at most one link, so both bodies are built from one list and
 * can never say different things. Pure.
 */
import { GRACE_DAYS } from '@erp/shared';
import { html, toHtmlString } from '../pdf/html.js';
import { formatDate } from '../pdf/print-format.js';

export const CHOOSE_PLAN_PATH = '/settings/subscription/choose-plan';

export interface BillingEmailContent {
  subject: string;
  html: string;
  text: string;
}

interface Link {
  label: string;
  url: string;
}

const SIGN_OFF = 'Small ERP, by Cipherverse';

function compose(subject: string, paragraphs: readonly string[], link?: Link): BillingEmailContent {
  const linkHtml = link ? html`<p><a href="${link.url}">${link.label}</a></p>` : '';
  const body = html`<div style="font-family: Arial, sans-serif; line-height: 1.5">
    ${paragraphs.map((paragraph) => html`<p>${paragraph}</p>`)} ${linkHtml}
    <p>${SIGN_OFF}</p>
  </div>`;
  const linkText = link ? [`${link.label}: ${link.url}`] : [];
  return {
    subject,
    html: toHtmlString(body),
    text: [...paragraphs, ...linkText, SIGN_OFF].join('\n\n'),
  };
}

function choosePlanLink(appUrl: string): Link {
  return { label: 'Choose a plan', url: `${appUrl}${CHOOSE_PLAN_PATH}` };
}

export interface TrialReminderFacts {
  companyName: string;
  trialEndsOn: string;
  /** Days of the trial left, today included. */
  daysLeft: number;
  appUrl: string;
}

export function trialReminderEmail(facts: TrialReminderFacts): BillingEmailContent {
  const days = facts.daysLeft === 1 ? '1 day' : `${String(facts.daysLeft)} days`;
  const endsOn = formatDate(facts.trialEndsOn) ?? facts.trialEndsOn;
  return compose(
    `${days} left in your Small ERP free trial`,
    [
      `Hello ${facts.companyName},`,
      `Your free trial ends on ${endsOn}. You have ${days} left, today included.`,
      'After that the app becomes read-only: you can still log in, view and export, but you cannot add or change anything until you choose a plan. Your data is safe.',
    ],
    choosePlanLink(facts.appUrl),
  );
}

export function paymentFailedEmail(facts: {
  companyName: string;
  appUrl: string;
}): BillingEmailContent {
  return compose(
    'Your Small ERP subscription payment did not go through',
    [
      `Hello ${facts.companyName},`,
      'We could not take your subscription payment. Razorpay will try again by itself.',
      `After a paid period ends you have ${String(GRACE_DAYS)} days of grace. After that the app is read-only until the payment is made. Your data is safe.`,
      'Please check your card or bank account, or pay again from the link below.',
    ],
    choosePlanLink(facts.appUrl),
  );
}

/** Razorpay has given up (its `halted` state): nothing is charged any more until they pay again. */
export function paymentStoppedEmail(facts: {
  companyName: string;
  appUrl: string;
}): BillingEmailContent {
  return compose(
    'Your Small ERP automatic payment has stopped',
    [
      `Hello ${facts.companyName},`,
      'We tried several times but could not take your subscription payment, so the automatic payment has stopped. It will not be tried again.',
      `After a paid period ends you have ${String(GRACE_DAYS)} days of grace. After that the app is read-only until you pay. Your data is safe.`,
      'Please pay again from the link below. This also turns auto-renewal on again.',
    ],
    choosePlanLink(facts.appUrl),
  );
}

export function gstInvoiceEmail(facts: {
  companyName: string;
  fileName: string;
}): BillingEmailContent {
  return compose('Your Small ERP GST invoice', [
    `Hello ${facts.companyName},`,
    `Thank you for your payment. Your GST invoice is attached (${facts.fileName}).`,
    'You can also download it any time from Settings, Subscription.',
  ]);
}
