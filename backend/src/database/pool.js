// Database connection. Two modes:
//   postgres - a real PostgreSQL server (DATABASE_URL). Use this for anything real.
//   memory   - an in-process fake Postgres (pg-mem) so a beginner can try the app with
//              nothing installed. Data disappears when the server stops.
import pg from 'pg';

export async function createDatabase(config, logger) {
  let pool;
  let kind;
  if (config.db.mode === 'memory') {
    const { newDb } = await import('pg-mem');
    const memory = newDb();
    const { Pool } = memory.adapters.createPg();
    pool = new Pool();
    kind = 'memory';
  } else {
    const ssl = config.db.ssl === 'true' ? true : config.db.ssl === 'no-verify' ? { rejectUnauthorized: false } : undefined;
    pool = new pg.Pool({
      connectionString: config.db.url,
      ssl,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    // Without this handler an idle-connection error would crash the whole process.
    pool.on('error', (err) => logger?.error('database pool error', err));
    kind = 'postgres';
  }

  return {
    kind,
    query: (text, params) => pool.query(text, params),
    // Run several statements as one all-or-nothing unit.
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work({ query: (text, params) => client.query(text, params) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
