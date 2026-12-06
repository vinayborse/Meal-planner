import pg from 'pg';

const { Pool } = pg;

const globalState = (globalThis.__recipePlannerDb ??= {
  pool: null,
  schemaPromise: null,
  isMock: false
});

export function getConnectionString() {
  const direct = (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.NEON_DATABASE_URL ||
    ''
  ).trim();
  if (direct) return direct;

  // Support custom Vercel Storage integration prefixes (e.g. MEAL_POSTGRES_URL / STORAGE_DATABASE_URL)
  for (const [key, val] of Object.entries(process.env)) {
    if (
      typeof val === 'string' &&
      val.trim() &&
      (key.endsWith('_POSTGRES_URL') || key.endsWith('_DATABASE_URL'))
    ) {
      return val.trim();
    }
  }
  return '';
}

export function setPoolForTesting(customPool) {
  globalState.pool = customPool;
  globalState.schemaPromise = null;
  globalState.isMock = Boolean(customPool);
}

export function getPool() {
  if (globalState.pool) return globalState.pool;

  const connectionString = getConnectionString();
  if (!connectionString) {
    const err = new Error('Postgres database is not configured. Set DATABASE_URL or POSTGRES_URL.');
    err.statusCode = 500;
    throw err;
  }

  const isLocalHost =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');

  globalState.pool = new Pool({
    connectionString,
    max: 3,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000,
    allowExitOnIdle: true,
    ssl: isLocalHost ? false : { rejectUnauthorized: false }
  });

  return globalState.pool;
}

export async function ensureSchema() {
  if (globalState.schemaPromise) return globalState.schemaPromise;

  globalState.schemaPromise = (async () => {
    const pool = getPool();

    if (!globalState.isMock) {
      const { rows } = await pool.query("SELECT to_regclass('public.plan_entries') AS tbl");
      if (rows[0]?.tbl) {
        return;
      }
    }

    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        email TEXT,
        pending_email TEXT,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'ROLE_USER',
        verified BOOLEAN NOT NULL DEFAULT FALSE,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        otp TEXT,
        otp_generated_at TIMESTAMPTZ,
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email)) WHERE email IS NOT NULL;

      CREATE TABLE IF NOT EXISTS recipes (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        name_hindi TEXT,
        diet_pref TEXT,
        cuisine TEXT,
        prep_time INTEGER NOT NULL DEFAULT 15,
        meal_type TEXT,
        calories INTEGER NOT NULL DEFAULT 0,
        servings INTEGER,
        macros TEXT,
        image_url TEXT,
        ingredients TEXT NOT NULL,
        ingredients_hindi TEXT,
        instructions TEXT NOT NULL,
        instructions_hindi TEXT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_recipes_user_id ON recipes (user_id);

      CREATE TABLE IF NOT EXISTS plan_entries (
        id SERIAL PRIMARY KEY,
        plan_day TEXT NOT NULL,
        recipe_id BIGINT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_plans_user_id ON plan_entries (user_id);
    `);

    await pool.query(`
      DO $$
      DECLARE
        seq_name TEXT := pg_get_serial_sequence('recipes', 'id');
        max_id BIGINT;
      BEGIN
        IF seq_name IS NOT NULL THEN
          SELECT COALESCE(MAX(id), 0) INTO max_id FROM recipes;
          IF max_id < 10000 THEN
            PERFORM setval(seq_name, 10000, true);
          END IF;
        END IF;
      END $$;
    `);
  })().catch((err) => {
    globalState.schemaPromise = null;
    throw err;
  });

  return globalState.schemaPromise;
}

export async function query(text, params = []) {
  await ensureSchema();
  return getPool().query(text, params);
}
