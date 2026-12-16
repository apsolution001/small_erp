/**
 * The app's outgoing email (SMTP) settings, kept by the Cipherverse team (owner decisions
 * 2026-12-16). One platform row (core/email/email-settings.repo.ts); every email the app sends goes
 * through it (`app.email`, core/email/settings-email-sender.ts), so a save takes effect on the
 * next email without a restart.
 *
 * - The password is sealed (AES-256-GCM, `app.settingsSecrets`) before it is stored and is never
 *   returned: answers carry `passwordSet` / `passwordNeedsReentry` only.
 * - Saving with an empty password keeps the saved one; the first save, or a save while the saved
 *   one cannot be opened (key changed), needs a password.
 * - Save = ONE platform transaction: lock the row, write it, write the `platform.email_settings.update`
 *   audit row (changed values, never the password; `credentialReplaced` says whether it changed).
 * - Test = one email through the saved settings to the address given, then a
 *   `platform.email_settings.test` audit row with the outcome.
 */
import type {
  PlatformEmailSettings,
  PlatformEmailSettingsValues,
  PlatformEmailTestResult,
} from '@erp/shared';
import { changedFields, createdFields } from '../../../core/audit/audit.js';
import type { SecretBox } from '../../../core/crypto/secret-box.js';
import { EmailError, type EmailSender } from '../../../core/email/email.js';
import {
  findEmailSettingsRow,
  findEmailSettingsWithEditor,
  saveEmailSettingsRow,
} from '../../../core/email/email-settings.repo.js';
import { SMTP_PASSWORD_CONTEXT } from '../../../core/email/settings-email-sender.js';
import { fieldErrors } from '../../../core/http/app-error.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import type { PlatformEmailSettingsRow } from '../../../db/schema/platform-settings.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';

const ENTITY_TYPE = 'platform_email_settings';

/** What the form starts from while nothing is saved (STARTTLS on 587 suits Google and ZeptoMail). */
const NOT_CONFIGURED: PlatformEmailSettings = {
  configured: false,
  host: '',
  port: 587,
  security: 'starttls',
  username: '',
  fromAddress: '',
  fromName: '',
  passwordSet: false,
  passwordNeedsReentry: false,
  updatedAt: null,
  updatedByName: null,
};

export const PASSWORD_REQUIRED = 'Enter the SMTP password (for Google: an App Password).';
export const PASSWORD_REENTRY_REQUIRED =
  'The saved password cannot be read any more (the server key changed). Enter it again.';

/** The values shown and audited: everything except the sealed password and the bookkeeping. */
function visibleFields(row: PlatformEmailSettingsRow) {
  return {
    host: row.host,
    port: row.port,
    security: row.security,
    username: row.username,
    fromAddress: row.fromAddress,
    fromName: row.fromName,
  };
}

/** True when the saved password can be opened with the current key. */
function canOpen(secrets: SecretBox, sealed: string): boolean {
  try {
    secrets.open(sealed, SMTP_PASSWORD_CONTEXT);
    return true;
  } catch {
    return false;
  }
}

function toSettings(
  row: PlatformEmailSettingsRow,
  updatedByName: string | null,
  secrets: SecretBox,
): PlatformEmailSettings {
  return {
    configured: true,
    ...visibleFields(row),
    passwordSet: true,
    passwordNeedsReentry: !canOpen(secrets, row.passwordSealed),
    updatedAt: row.updatedAt.toISOString(),
    updatedByName,
  };
}

export async function getEmailSettings(
  ctx: PlatformServiceContext,
  secrets: SecretBox,
): Promise<PlatformEmailSettings> {
  const found = await findEmailSettingsWithEditor(ctx.db);
  return found ? toSettings(found.row, found.updatedByName, secrets) : NOT_CONFIGURED;
}

export async function saveEmailSettings(
  ctx: PlatformServiceContext,
  secrets: SecretBox,
  input: PlatformEmailSettingsValues,
): Promise<PlatformEmailSettings> {
  return ctx.db.transaction(async (tx) => {
    // The row lock queues two team members saving at once; the second sees the first's row.
    const before = await findEmailSettingsRow(tx, { lock: true });
    const newPassword = input.password !== '';
    if (!newPassword) {
      if (!before) throw fieldErrors([{ path: 'password', message: PASSWORD_REQUIRED }]);
      if (!canOpen(secrets, before.passwordSealed)) {
        throw fieldErrors([{ path: 'password', message: PASSWORD_REENTRY_REQUIRED }]);
      }
    }
    const passwordSealed = newPassword
      ? secrets.seal(input.password, SMTP_PASSWORD_CONTEXT)
      : (before?.passwordSealed ?? '');

    const row = await saveEmailSettingsRow(tx, {
      host: input.host,
      port: input.port,
      security: input.security,
      username: input.username,
      passwordSealed,
      fromAddress: input.fromAddress,
      fromName: input.fromName,
      updatedBy: ctx.platformUserId,
      updatedAt: ctx.now,
    });

    const after = visibleFields(row);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.email_settings.update',
      entityType: ENTITY_TYPE,
      changes: {
        ...(before ? changedFields(visibleFields(before), after) : createdFields(after)),
        // Whether the password changed, never the password ("credential" passes the secret filter
        // on purpose: it is a yes / no, not a secret).
        credentialReplaced: { to: newPassword },
      },
    });

    const saved = await findEmailSettingsWithEditor(tx);
    if (!saved) throw new Error('The email settings row vanished inside its own transaction');
    return toSettings(saved.row, saved.updatedByName, secrets);
  });
}

/** The test email's text. Plain words only: nothing from the request goes into the HTML. */
function testMessage(to: string) {
  return {
    to: [{ address: to }],
    subject: 'Small ERP: test email',
    html: '<p>This is a test email from Small ERP.</p><p>If you can read it, the email settings work.</p>',
    text: 'This is a test email from Small ERP.\n\nIf you can read it, the email settings work.',
  };
}

/**
 * Sends one test email through the saved settings. A refused send is a result (`ok: false` and
 * the reason), not an API error: the screen shows it next to the button.
 */
export async function sendTestEmail(
  ctx: PlatformServiceContext,
  email: EmailSender,
  to: string,
): Promise<PlatformEmailTestResult> {
  let result: PlatformEmailTestResult;
  let code: string | null = null;
  try {
    await email.send(testMessage(to));
    result = { ok: true, message: `Test email sent to ${to}. Check that inbox (and spam).` };
  } catch (error) {
    // Anything other than an EmailError is a bug of ours: the error plugin answers 500 for it.
    if (!(error instanceof EmailError)) throw error;
    result = { ok: false, message: error.message };
    code = error.providerCode;
  }

  await ctx.db.transaction((tx) =>
    writePlatformAudit(tx, ctx.actor, {
      action: 'platform.email_settings.test',
      entityType: ENTITY_TYPE,
      outcome: result.ok ? 'success' : 'failed',
      changes: {
        to: { to },
        ...(result.ok ? {} : { error: { to: result.message }, code: { to: code } }),
      },
    }),
  );
  return result;
}
