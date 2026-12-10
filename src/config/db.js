import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config();
const { Pool, types } = pg;

// Keep DATE columns as plain "YYYY-MM-DD" strings so they never shift by timezone.
types.setTypeParser(1082, value => value);

const useSsl = process.env.DB_SSL === 'true' ||
  (process.env.NODE_ENV === 'production' && process.env.DB_SSL !== 'false');

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: false } : false
});

// Routes call db.query / query; tests replace db.query with a mock.
export const db = {
  query: (text, params) => pool.query(text, params),
  connect: () => pool.connect()
};
export const query = (text, params) => db.query(text, params);
