// Creates an administrator from the command line (if you can't use the first-run screen).
// Usage: npm run create-admin -- <username> "<Display Name>"
import { randomBytes } from 'node:crypto';
import { closeDb, db, ready } from '../server/db.js';
import { hashPassword } from '../server/security.js';

const [username, ...name] = process.argv.slice(2);
if (!username) {
  console.error('Usage: npm run create-admin -- <username> "<Display Name>"');
  process.exit(1);
}
await ready();
const q = await db();
const password = randomBytes(9).toString('base64url');
const [u] = await q.query<{ id: string }>(
  `INSERT INTO users (username, display_name, password_hash, must_change_password) VALUES (lower($1), $2, $3, true) RETURNING id`,
  [username, name.join(' ') || username, await hashPassword(password)],
);
await q.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = 'Administrator'`, [u.id]);
console.log(`Created ${username}. Temporary password: ${password}\nThey will be asked to choose a new one when they sign in.`);
await closeDb();
