/** The words of the billing emails (pure): subject, both bodies, links and HTML escaping. */
import { describe, expect, it } from 'vitest';
import {
  gstInvoiceEmail,
  paymentFailedEmail,
  paymentStoppedEmail,
  trialReminderEmail,
} from './billing-email-templates.js';

const APP = 'https://app.example.com';
const LINK = `${APP}/settings/subscription/choose-plan`;

const reminder = (daysLeft: number, companyName = 'Acme') =>
  trialReminderEmail({ companyName, trialEndsOn: '2027-03-14', daysLeft, appUrl: APP });

describe('positive cases', () => {
  it('the trial reminder says the days left, the end date, read-only and links to the plans', () => {
    const email = reminder(8);
    expect(email.subject).toBe('8 days left in your Small ERP free trial');
    for (const body of [email.html, email.text]) {
      expect(body).toContain('14 Mar 2027');
      expect(body).toContain('read-only');
      expect(body).toContain(LINK);
    }
  });

  it('the failed payment email names the 7 days of grace and links to the plans', () => {
    const email = paymentFailedEmail({ companyName: 'Acme', appUrl: APP });
    expect(email.text).toContain('7 days of grace');
    expect(email.html).toContain(LINK);
    expect(email.text).toContain(`Choose a plan: ${LINK}`);
  });

  it('the stopped payment email says it stopped and links to paying again', () => {
    const email = paymentStoppedEmail({ companyName: 'Acme', appUrl: APP });
    expect(email.subject).toBe('Your Small ERP automatic payment has stopped');
    expect(email.text).toContain('Please pay again');
    expect(email.html).toContain(LINK);
  });

  it('the invoice email names the attached file', () => {
    const email = gstInvoiceEmail({ companyName: 'Acme', fileName: 'SUB-0327-0001.pdf' });
    expect(email.subject).toBe('Your Small ERP GST invoice');
    expect(email.html).toContain('SUB-0327-0001.pdf');
    expect(email.text).toContain('SUB-0327-0001.pdf');
  });
});

describe('negative cases', () => {
  it('the stopped payment email never says that Razorpay will try again', () => {
    const stopped = paymentStoppedEmail({ companyName: 'Acme', appUrl: APP });
    expect(stopped.text).not.toContain('Razorpay will try again');
    expect(paymentFailedEmail({ companyName: 'Acme', appUrl: APP }).text).toContain(
      'Razorpay will try again',
    );
  });

  it('the invoice email has no payment link', () => {
    const email = gstInvoiceEmail({ companyName: 'Acme', fileName: 'a.pdf' });
    expect(email.html).not.toContain('<a ');
    expect(email.text).not.toContain('choose-plan');
  });
});

describe('edge cases', () => {
  it('one day left is singular', () => {
    expect(reminder(1).subject).toBe('1 day left in your Small ERP free trial');
  });

  it('markup in a company name is escaped in HTML and kept as typed in plain text', () => {
    const name = '<img src=x onerror=alert(1)> & Sons';
    const emails = [
      reminder(3, name),
      paymentFailedEmail({ companyName: name, appUrl: APP }),
      paymentStoppedEmail({ companyName: name, appUrl: APP }),
      gstInvoiceEmail({ companyName: name, fileName: 'a.pdf' }),
    ];
    for (const email of emails) {
      expect(email.html).not.toContain('<img');
      expect(email.html).toContain('&lt;img');
      expect(email.html).toContain('&amp; Sons');
      expect(email.text).toContain(name);
    }
  });
});
