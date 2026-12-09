import { drizzle } from 'drizzle-orm/postgres-js';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import * as schema from './schema/index.js';
import dbPlugin, { type DatabaseHandle } from './plugin.js';

function fakeHandle(): DatabaseHandle & { closed: number } {
  const handle = {
    db: drizzle.mock({ schema }),
    closed: 0,
    close: () => {
      handle.closed += 1;
      return Promise.resolve();
    },
  };
  return handle;
}

describe('db plugin', () => {
  it('exposes the handle as app.db and closes it on shutdown when the app owns it', async () => {
    const handle = fakeHandle();
    const app = Fastify();
    await app.register(dbPlugin, { handle, owned: true });
    await app.ready();
    expect(app.db).toBe(handle.db);
    await app.close();
    expect(handle.closed).toBe(1);
  });

  it('leaves an injected handle open (the caller owns it)', async () => {
    const handle = fakeHandle();
    const app = Fastify();
    await app.register(dbPlugin, { handle, owned: false });
    await app.close();
    expect(handle.closed).toBe(0);
  });

  it('throws service_unavailable when there is no database', async () => {
    const app = Fastify();
    await app.register(dbPlugin, { handle: null, owned: false });
    expect(() => app.db).toThrow(expect.objectContaining({ code: 'service_unavailable' }));
    await app.close();
  });
});
