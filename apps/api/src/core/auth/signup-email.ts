/**
 * The OTP email of the public sign-up. Anyone can type anyone's address into the sign-up form, so
 * nothing the visitor typed (not even the name) goes into the email: it can't be used to send
 * somebody else's words from our address. The code is not in the subject either, because the email
 * sender logs subjects.
 */
import { OTP_VALID_MINUTES } from '@erp/shared';
import type { EmailMessage } from '../email/email.js';
import { html, toHtmlString } from '../pdf/html.js';

export function signupOtpMessage(to: string, otp: string): EmailMessage {
  const validity = `The code works for ${String(OTP_VALID_MINUTES)} minutes. Do not share it with anyone.`;
  const ignore = 'If you did not sign up for Small ERP, ignore this email.';
  return {
    to: [{ address: to }],
    subject: 'Small ERP: your sign-up code',
    html: toHtmlString(
      html`<p>Your Small ERP sign-up code is:</p>
        <p><strong>${otp}</strong></p>
        <p>${validity}</p>
        <p>${ignore}</p>`,
    ),
    text: `Your Small ERP sign-up code is: ${otp}\n\n${validity}\n\n${ignore}`,
  };
}
