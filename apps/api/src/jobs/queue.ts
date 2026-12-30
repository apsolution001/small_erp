/**
 * The BullMQ queue of the background jobs and their schedules. Every job is safe to run twice and
 * on two workers, so a repeated or overlapping run does no harm.
 *
 * BullMQ gets connections of its own, built from REDIS_URL with `maxRetriesPerRequest: null`
 * (core/redis.ts). They are ioredis instances, not option objects: in an ES module BullMQ cannot
 * load ioredis by itself. BullMQ does not close instances it was given, so `close` does.
 */
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { JobContext } from './billing-email-message.js';
import { deleteOldPasswordResets, deleteOldSignupRequests } from './cleanup.job.js';
import { queueLowStockAlerts } from './low-stock-alerts.job.js';
import { retryGatewayEvents } from './retry-gateway-events.job.js';
import { sendDueBillingEmails } from './send-billing-emails.job.js';
import { sendDueInvoiceEmails } from './send-invoice-emails.job.js';
import { sendDueLowStockEmails } from './send-low-stock-emails.job.js';
import { queueTrialReminders } from './trial-reminders.job.js';

const QUEUE_NAME = 'erp-jobs';
const TIME_ZONE = 'Asia/Kolkata';
/** Finished jobs kept for looking at; older ones are removed from Redis. */
const KEEP = { removeOnComplete: { count: 100 }, removeOnFail: { count: 500 } };

type JobName =
  | 'billing-emails'
  | 'invoice-emails'
  | 'low-stock-emails'
  | 'low-stock-alerts'
  | 'gateway-events'
  | 'trial-reminders'
  | 'cleanup';

const HANDLERS: Readonly<Record<JobName, (context: JobContext) => Promise<void>>> = {
  'billing-emails': sendDueBillingEmails,
  'invoice-emails': sendDueInvoiceEmails,
  'low-stock-emails': sendDueLowStockEmails,
  'low-stock-alerts': (context) => queueLowStockAlerts(context, new Date()),
  'gateway-events': (context) => retryGatewayEvents(context.app, new Date()),
  'trial-reminders': (context) => queueTrialReminders(context.app.db, new Date()),
  cleanup: async (context) => {
    const now = new Date();
    await deleteOldSignupRequests(context.app.db, now);
    await deleteOldPasswordResets(context.app.db, now);
  },
};

const SCHEDULES: Readonly<Record<JobName, { every: number } | { pattern: string; tz: string }>> = {
  'billing-emails': { every: 60_000 },
  'invoice-emails': { every: 60_000 },
  'low-stock-emails': { every: 60_000 },
  'low-stock-alerts': { pattern: '0 9 * * *', tz: TIME_ZONE },
  'gateway-events': { every: 15 * 60_000 },
  'trial-reminders': { pattern: '0 9 * * *', tz: TIME_ZONE },
  cleanup: { pattern: '30 2 * * *', tz: TIME_ZONE },
};

export interface JobRunner {
  /** Registers the schedules and runs the daily email checks once (the worker may have been down). */
  start(): Promise<void>;
  /** Lets the running job finish, then closes the Redis connections. */
  close(): Promise<void>;
}

function connect(redisUrl: string, context: JobContext): Redis {
  const connection = new Redis(redisUrl, {
    connectionName: 'erp-worker',
    maxRetriesPerRequest: null,
  });
  connection.on('error', (error: unknown) => {
    context.app.log.warn({ err: error }, 'worker redis connection error');
  });
  return connection;
}

async function schedule(queue: Queue): Promise<void> {
  for (const [name, repeat] of Object.entries(SCHEDULES)) {
    await queue.upsertJobScheduler(name, repeat, { name, opts: KEEP });
  }
  await queue.add('trial-reminders', {}, KEEP);
  await queue.add('low-stock-alerts', {}, KEEP);
}

export function createJobRunner(redisUrl: string, context: JobContext): JobRunner {
  const { log } = context.app;
  const queueConnection = connect(redisUrl, context);
  const workerConnection = connect(redisUrl, context);
  const queue = new Queue(QUEUE_NAME, { connection: queueConnection });
  const worker = new Worker(
    QUEUE_NAME,
    async (job: Job) => {
      const handler = HANDLERS[job.name as JobName] as (typeof HANDLERS)[JobName] | undefined;
      if (!handler) throw new Error(`Unknown job "${job.name}"`);
      await handler(context);
    },
    // Two at a time: a long email run never delays the daily jobs.
    { connection: workerConnection, concurrency: 2 },
  );
  queue.on('error', (error) => {
    log.warn({ err: error }, 'job queue error');
  });
  worker.on('error', (error) => {
    log.warn({ err: error }, 'job worker error');
  });
  worker.on('failed', (job, error) => {
    log.error({ err: error, job: job?.name }, 'background job failed');
  });

  return {
    start: () => schedule(queue),
    async close() {
      await worker.close();
      await queue.close();
      await Promise.all([workerConnection.quit(), queueConnection.quit()]);
    },
  };
}
