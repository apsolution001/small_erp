/**
 * `app.email`: the process's one `EmailSender`, registered once by `buildApp`. Like the PDF
 * renderer it can be injected (`AppDependencies.email`), so tests record emails instead of
 * sending them.
 *
 * Without `ZEPTOMAIL_TOKEN` (development, tests) nothing is sent: each email is logged as
 * skipped with its subject and recipient count, never its addresses or body.
 */
import type { FastifyBaseLogger, FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import type { AppConfig } from '../config/env.js';
import { assertSendable, type EmailSender } from './email.js';
import { createZeptoMailSender } from './zeptomail.js';

declare module 'fastify' {
  interface FastifyInstance {
    readonly email: EmailSender;
  }
}

export interface EmailPluginOptions {
  /** `undefined` = build the sender from the config; a value = use it as is. */
  sender: EmailSender | undefined;
  config: Pick<
    AppConfig,
    'ZEPTOMAIL_TOKEN' | 'ZEPTOMAIL_API_URL' | 'MAIL_FROM_ADDRESS' | 'MAIL_FROM_NAME'
  >;
}

/** The sender used while no provider is configured: checks the message, logs, sends nothing. */
export function createSkippingEmailSender(log: FastifyBaseLogger): EmailSender {
  return {
    send(message) {
      assertSendable(message);
      log.info(
        { subject: message.subject, recipients: message.to.length },
        'email not sent: ZEPTOMAIL_TOKEN is not set',
      );
      return Promise.resolve();
    },
  };
}

/** The sender for `config`: ZeptoMail with a token, else the skipping sender. */
export function emailSenderFor(
  config: EmailPluginOptions['config'],
  log: FastifyBaseLogger,
): EmailSender {
  if (config.ZEPTOMAIL_TOKEN === '') return createSkippingEmailSender(log);
  return createZeptoMailSender({
    apiUrl: config.ZEPTOMAIL_API_URL,
    token: config.ZEPTOMAIL_TOKEN,
    from: { address: config.MAIL_FROM_ADDRESS, name: config.MAIL_FROM_NAME },
  });
}

const emailPlugin: FastifyPluginCallback<EmailPluginOptions> = (app, options, done) => {
  app.decorate(
    'email',
    options.sender ?? emailSenderFor(options.config, app.log.child({ component: 'email' })),
  );
  done();
};

export default fp(emailPlugin, { name: 'erp-email', fastify: '5.x' });
