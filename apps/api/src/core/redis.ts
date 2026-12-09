/**
 * Shared Redis connection for request-path features (rate-limit counters now; caches later).
 * BullMQ workers open their OWN connections: it needs `maxRetriesPerRequest: null`, while
 * request-path calls must fail fast instead of hanging a request.
 *
 * `app.redis` is null when no Redis is configured for this app instance (tests): consumers fall
 * back (the rate limit uses its in-memory store).
 */
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import { Redis } from 'ioredis';

declare module 'fastify' {
  interface FastifyInstance {
    redis: Redis | null;
  }
}

export interface RedisPluginOptions {
  client: Redis | null;
  /** Close the client when the app closes (true when the app created it). */
  owned: boolean;
}

/** Request-path settings: fail a command after one retry instead of queueing it forever. */
export function createRedisClient(url: string): Redis {
  return new Redis(url, {
    connectionName: 'erp-api',
    connectTimeout: 2_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
}

const redisPlugin: FastifyPluginCallback<RedisPluginOptions> = (app, options, done) => {
  const { client, owned } = options;
  app.decorate('redis', client);
  if (!client) {
    done();
    return;
  }

  // ioredis reconnects on its own and emits `error` on every failed attempt; log the first one
  // and the recovery, not one line per retry.
  // Errors of commands cut off by our own shutdown are expected, not an outage.
  let healthy = true;
  let closing = false;
  client.on('error', (error: unknown) => {
    if (!healthy || closing) return;
    healthy = false;
    app.log.warn({ err: error }, 'redis unavailable; rate limits are skipped until it is back');
  });
  client.on('ready', () => {
    if (healthy) return;
    healthy = true;
    app.log.info('redis connection restored');
  });

  if (owned) {
    app.addHook('onClose', async () => {
      closing = true;
      if (client.status === 'ready') {
        await client.quit();
      } else {
        client.disconnect();
      }
    });
  }
  done();
};

export default fp(redisPlugin, { name: 'erp-redis', fastify: '5.x' });
