import { readFile } from 'node:fs/promises';
import { pool } from './db.js';
const sql = await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8');
try { await pool.query(sql); console.log('Database tables created successfully.'); }
catch (error) { console.error(error.message); process.exitCode = 1; }
finally { await pool.end(); }
