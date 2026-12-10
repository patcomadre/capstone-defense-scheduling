// Usage (PowerShell):
//   $env:NEW_PASSWORD = "a-new-strong-password"; node src/config/reset-panelist-password.js panelist@example.com
import bcrypt from 'bcryptjs';
import { pool } from './db.js';

const email = process.argv[2];
const password = process.env.NEW_PASSWORD;

try {
  if (!email) throw new Error('Usage: node src/config/reset-panelist-password.js <email>');
  if (!password || password.length < 12) throw new Error('Set NEW_PASSWORD (at least 12 characters).');

  const hash = await bcrypt.hash(password, 12);
  const result = await pool.query(
    'UPDATE users SET password_hash = $1 WHERE email = $2',
    [hash, email.toLowerCase()]
  );
  console.log(result.rowCount === 1 ? 'Password updated successfully.' : 'Account not found.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
