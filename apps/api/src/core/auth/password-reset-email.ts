/**
 * The code email of a forgotten password. As in the sign-up email, nothing a visitor typed goes
 * into it, and the code is not in the subject (the email sender logs subjects).
 */
import { OTP_VALID_MINUTES } from '@erp/shared';
import type { EmailMessage } from '../email/email.js';
import { html, toHtmlString } from '../pdf/html.js';

export function passwordResetOtpMessage(to: string, otp: string): EmailMessage {
  const validity = `The code works for ${String(OTP_VALID_MINUTES)} minutes. Do not share it with anyone.`;
  const ignore = 'If you did not ask for this, ignore this email. Your password stays the same.';
  return {
    to: [{ address: to }],
    subject: 'Small ERP: your password reset code',
    html: toHtmlString(
      html`<p>Your Small ERP password reset code is:</p>
        <p><strong>${otp}</strong></p>
        <p>${validity}</p>
        <p>${ignore}</p>`,
    ),
    text: `Your Small ERP password reset code is: ${otp}\n\n${validity}\n\n${ignore}`,
  };
}
