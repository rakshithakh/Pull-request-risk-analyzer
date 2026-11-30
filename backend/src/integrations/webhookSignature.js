// GitHub signs every webhook with HMAC-SHA256 using the secret you configured.
// We recompute the signature over the RAW request body and compare in constant time.
import { createHmac, timingSafeEqual } from 'node:crypto';

export function signPayload(secret, rawBody) {
  return 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyGithubSignature(secret, rawBody, header) {
  if (!secret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  if (!/^[0-9a-f]{64}$/i.test(header.slice(7))) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(header.slice(7), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
