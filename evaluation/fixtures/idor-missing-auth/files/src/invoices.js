import db from './db.js';

export async function getInvoice(req, res) {
  const { rows } = await db.query('SELECT * FROM invoices WHERE id = $1', [req.params.id]);
  res.json(rows[0]);
}
