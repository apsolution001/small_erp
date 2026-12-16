/**
 * `app.email`: the process's one `EmailSender`, registered once by `buildApp`. Like the PDF
 * renderer it can be injected (`AppDependencies.email`), so tests record emails instead of
 * sending them.
 *
 * Without an injected sender it sends over SMTP with the settings the Cipherverse team saved in
 * the panel (settings-email-sender.ts), read from the database before each send. Nothing saved
 * (or no database, as in most tests) = every send rejects with `EmailNotConfiguredError`, logged;
 * nothing else in the app depends on email working.
 *
 * Also decorates `app.settingsSecrets`: the `SecretBox` (key `SETTINGS_ENCRYPTION_KEY`) that seals
 * the SMTP password when the email settings are saved and opens it here. Email settings are its
 * only user today, so it lives with them.
 */
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import type { AppConfig } from '../config/env.js';
import { createSecretBox, type SecretBox } from '../crypto/secret-box.js';
import type { EmailSender } from './email.js';
import { findEmailSettingsRow } from './email-settings.repo.js';
import { createSettingsEmailSender } from './settings-email-sender.js';

declare module 'fastify' {
  interface FastifyInstance {
    readonly email: EmailSender;
    /** Seals / opens secrets stored in settings tables (the SMTP password). */
    readonly settingsSecrets: SecretBox;
  }
}

export interface EmailPluginOptions {
  /** `undefined` = send through the saved SMTP settings; a value = use it as is (tests). */
  sender: EmailSender | undefined;
  config: Pick<AppConfig, 'SETTINGS_ENCRYPTION_KEY'>;
}

const emailPlugin: FastifyPluginCallback<EmailPluginOptions> = (app, options, done) => {
  const secrets = createSecretBox(options.config.SETTINGS_ENCRYPTION_KEY);
  app.decorate('settingsSecrets', secrets);

  if (options.sender !== undefined) {
    app.decorate('email', options.sender);
    done();
    return;
  }

  const sender = createSettingsEmailSender({
    loadSettings: () =>
      app.hasDatabase ? findEmailSettingsRow(app.db) : Promise.resolve(undefined),
    secrets,
    log: app.log.child({ component: 'email' }),
  });
  app.decorate('email', sender);
  app.addHook('onClose', (_instance, hookDone) => {
    sender.close();
    hookDone();
  });
  done();
};

export default fp(emailPlugin, { name: 'erp-email', fastify: '5.x', dependencies: ['erp-db'] });
