import mongoose from 'mongoose';
import { closePg, db, pgConfigured } from './pg';
import { pgDriver } from '../db/pgMongooseDriver';

/**
 * Connects the site's data.
 *
 * With DATABASE_URL set, everything (blogs, leads, mailbox, admins...) is kept
 * in PostgreSQL on our own VPS. The models are still written with mongoose,
 * but mongoose stores into PostgreSQL (see db/pgMongooseDriver.ts).
 *
 * Without DATABASE_URL the old MongoDB (MONGO_URI) is still used, so the site
 * keeps running until the data has been copied: npm run migrate:postgres
 */
const connectDB = async (): Promise<void> => {
  try {
    if (pgConfigured()) {
      await warnIfNotCopied(); // before connecting: connecting creates the (empty) tables
      mongoose.setDriver(pgDriver(() => db()));
      await mongoose.connect('postgres');
      console.log('PostgreSQL connected: site data is stored in PostgreSQL');
      return;
    }
    const uri = process.env.MONGO_URI as string;
    if (!uri) throw new Error('DATABASE_URL is not defined in environment variables');
    await mongoose.connect(uri);
    console.log('MongoDB connected (old storage). Set DATABASE_URL and run "npm run migrate:postgres" to move to PostgreSQL.');
  } catch (error) {
    console.error('Database connection error:', error);
    process.exit(1);
  }
};

/** Says so loudly when PostgreSQL is in use but the old data was never copied into it. */
async function warnIfNotCopied(): Promise<void> {
  if (!process.env.MONGO_URI) return;
  try {
    const { rows } = await db().query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'docs'");
    if (rows[0].n === 0) console.warn('PostgreSQL holds no site data yet. Copy the old data once with: npm run migrate:postgres');
  } catch {
    /* only a hint, never a reason to stop */
  }
}

/** For one-off scripts: lets the process end. */
export async function closeDB(): Promise<void> {
  await mongoose.disconnect();
  await closePg();
}

export default connectDB;
