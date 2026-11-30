import crypto from 'node:crypto';

export function hashPassword(password) {
  return crypto.createHash('md5').update(password).digest('hex');
}

export function createResetToken() {
  const token = Math.random().toString(36).slice(2);
  return token;
}
