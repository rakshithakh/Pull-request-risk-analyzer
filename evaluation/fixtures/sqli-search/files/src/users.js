import db from './db.js';

export async function searchUsers(req, res) {
  const name = req.query.name;
  const result = await db.query("SELECT * FROM users WHERE name = '" + name + "'");
  res.json(result.rows);
}

export async function getMe(req, res) {
  const result = await db.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  res.json(result.rows[0]);
}
