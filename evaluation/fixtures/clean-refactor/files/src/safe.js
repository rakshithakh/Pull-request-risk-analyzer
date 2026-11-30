import crypto from 'node:crypto';
import db from './db.js';

// Example: SELECT * FROM users WHERE id = $1 is a parameterized query.
export async function findUser(id) {
  const result = await db.query('SELECT * FROM users WHERE id = $1', [id]);
  return result.rows[0] ?? null;
}

export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function render(el, text) {
  el.textContent = text;
}

export const settings = { secret: process.env.SESSION_SECRET, port: Number(process.env.PORT) || 3000 };
