import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { closePg, db } from './config/pg';
import { copyFromMongo, incomplete } from './db/copyFromMongo';

dotenv.config();

/**
 * One-time move of all site data from MongoDB to PostgreSQL.
 *
 *     npm run migrate:postgres
 *
 * Needs both MONGO_URI (where the data is now) and DATABASE_URL (where it
 * goes) in .env. MongoDB is only read. Safe to run more than once.
 */
async function main() {
  const from = process.env.MONGO_URI;
  if (!from) throw new Error('MONGO_URI is not set: nothing to copy from.');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set: nowhere to copy to.');

  const client = new mongoose.mongo.MongoClient(from);
  await client.connect();
  try {
    console.log('Copying site data from MongoDB to PostgreSQL...');
    const report = await copyFromMongo(client.db() as any, () => db(), (line) => console.log(`  ${line}`));
    const total = report.reduce((sum, line) => sum + line.inMongo, 0);
    const short = incomplete(report);
    if (short.length > 0) {
      console.error(`NOT complete. Fewer documents in PostgreSQL for: ${short.map((l) => l.collection).join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log(`Done. ${total} documents in ${report.length} collections are in PostgreSQL. MongoDB was not changed.`);
    }
  } finally {
    await client.close();
    await closePg();
  }
}

main().catch((err) => {
  console.error('Copy failed:', err?.message || err);
  process.exit(1);
});
