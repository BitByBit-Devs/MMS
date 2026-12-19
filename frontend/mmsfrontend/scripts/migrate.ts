// Applies database changes. Runs automatically on the first request too; this is for doing it by hand.
import { closeDb, ready } from '../server/db.js';

await ready();
console.log('Database is up to date.');
await closeDb();
