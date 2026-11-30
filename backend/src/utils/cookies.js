// Small cookie helpers (no dependency) plus signed values for the OAuth "state" cookie.
import { createHmac, timingSafeEqual, createHash } from 'node:crypto';

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const name = part.slice(0, i).trim();
    if (!name) continue;
    try { out[name] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore malformed values */ }
  }
  return out;
}

export function serializeCookie(name, value, { maxAge, httpOnly = true, secure = false, sameSite = 'Lax', path = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export const clearCookie = (name, opts = {}) => serializeCookie(name, '', { ...opts, maxAge: 0 });

const b64 = (s) => Buffer.from(s).toString('base64url');
const mac = (secret, data) => createHmac('sha256', secret).update(data).digest('base64url');

// "payload.signature": tamper-proof, but readable. Use it only for non-secret data.
export function signValue(secret, obj) {
  const payload = b64(JSON.stringify(obj));
  return `${payload}.${mac(secret, payload)}`;
}

export function verifySigned(secret, token) {
  if (typeof token !== 'string') return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(secret, payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
}

// Compare two secrets without leaking where they differ.
export function safeEqual(a, b) {
  const x = createHash('sha256').update(String(a)).digest();
  const y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y);
}

// After signing in we send the user back to a page of OUR app. Accept only simple relative paths,
// so the login link can never be turned into an open redirect to another site.
export function safeNextPath(next) {
  if (typeof next !== 'string' || next.length > 200) return '/';
  if (!/^\/(?!\/)[A-Za-z0-9/_\-.?=&%#]*$/.test(next)) return '/';
  if (next.startsWith('/api/')) return '/';
  return next;
}
