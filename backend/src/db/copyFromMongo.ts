import { Db } from '../config/pg';
import { putDocuments } from './pgDocStore';

/**
 * Copies every collection of a MongoDB database into PostgreSQL, document by
 * document, keeping each document's id, dates and fields exactly.
 *
 * It only reads from MongoDB; nothing there is changed or removed. It can be
 * run again: documents already copied are refreshed, and a document that was
 * changed on the PostgreSQL side in the meantime is left as it is.
 */

export interface CopyLine {
  collection: string;
  inMongo: number;
  inPostgres: number;
}

/** The little of a MongoDB database this needs (the real one has much more). */
export interface MongoSource {
  listCollections(): { toArray(): Promise<Array<{ name: string; type?: string }>> };
  collection(name: string): {
    find(filter: object): { batchSize(n: number): AsyncIterable<Record<string, any>> };
    countDocuments(): Promise<number>;
  };
}

const BATCH = 200;

export async function copyFromMongo(source: MongoSource, getDb: () => Db, say: (line: string) => void = () => undefined): Promise<CopyLine[]> {
  const report: CopyLine[] = [];
  const collections = (await source.listCollections().toArray())
    .filter((c) => !c.name.startsWith('system.') && (c.type === undefined || c.type === 'collection'))
    .map((c) => c.name)
    .sort();

  for (const name of collections) {
    let batch: Record<string, any>[] = [];
    let copied = 0;
    for await (const doc of source.collection(name).find({}).batchSize(BATCH)) {
      batch.push(doc);
      if (batch.length >= BATCH) {
        await putDocuments(getDb, name, batch);
        copied += batch.length;
        batch = [];
      }
    }
    await putDocuments(getDb, name, batch);
    copied += batch.length;

    const inMongo = await source.collection(name).countDocuments();
    let inPostgres = 0;
    if (copied > 0) inPostgres = (await getDb().query(`SELECT count(*)::int AS n FROM docs."${name}"`)).rows[0].n;
    report.push({ collection: name, inMongo, inPostgres });
    say(`${name}: ${inMongo} in MongoDB, ${inPostgres} now in PostgreSQL`);
  }
  return report;
}

/** Collections where PostgreSQL ended up with fewer documents than MongoDB has. */
export const incomplete = (report: CopyLine[]): CopyLine[] => report.filter((line) => line.inPostgres < line.inMongo);
