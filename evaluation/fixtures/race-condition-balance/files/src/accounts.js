export async function withdraw(db, accountId, amount) {
  const { rows } = await db.query('SELECT balance FROM accounts WHERE id = $1', [accountId]);
  if (rows[0].balance < amount) throw new Error('insufficient funds');
  await db.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [amount, accountId]);
}
