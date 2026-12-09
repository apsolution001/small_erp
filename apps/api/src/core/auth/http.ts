/**
 * Glue between Fastify requests / replies and Better Auth's Web `Headers`.
 */
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyReply, FastifyRequest } from 'fastify';

/** The request headers as Web `Headers` (what `auth.api.*` calls expect). */
export function requestHeaders(request: FastifyRequest): Headers {
  return fromNodeHeaders(request.headers);
}

/** Every `Set-Cookie` line of a Better Auth response. */
export function setCookiesOf(headers: Headers | null | undefined): string[] {
  return headers ? headers.getSetCookie() : [];
}

/** The `Set-Cookie` lines already on the reply. */
export function replySetCookies(reply: FastifyReply): string[] {
  const existing = reply.getHeader('set-cookie');
  if (existing === undefined) return [];
  return Array.isArray(existing) ? existing : [String(existing)];
}

/** Adds `Set-Cookie` lines to the reply after the ones already set. */
export function appendSetCookies(reply: FastifyReply, cookies: readonly string[]): void {
  if (cookies.length === 0) return;
  reply.header('set-cookie', [...replySetCookies(reply), ...cookies]);
}

/** Client details stored on a new session (trimmed to the column limits of the endpoint). */
export function clientInfo(request: FastifyRequest): { ipAddress: string; userAgent: string } {
  return {
    ipAddress: request.ip.slice(0, 100),
    userAgent: (request.headers['user-agent'] ?? '').slice(0, 1000),
  };
}
