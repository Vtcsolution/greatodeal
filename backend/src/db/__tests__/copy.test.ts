import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PGlite } from '@electric-sql/pglite';
import { Db } from '../../config/pg';
import { copyFromMongo, incomplete } from '../copyFromMongo';
import { PgDocDatabase } from '../pgDocStore';

// Fills a throwaway MongoDB on this computer with invented data, copies it to
// PostgreSQL and checks that every document arrived exactly as it was.
// Skipped when no MongoDB is running here.

const { EJSON, ObjectId } = mongoose.mongo.BSON;
const MONGO = `mongodb://127.0.0.1:27017/gd_copy_${process.pid}_${Date.now()}`;
const same = (a: unknown, b: unknown) => assert.equal(EJSON.stringify(a as any), EJSON.stringify(b as any));

test('all data is copied from MongoDB to PostgreSQL unchanged', async (t) => {
  const client = new mongoose.mongo.MongoClient(MONGO, { serverSelectionTimeoutMS: 1500 });
  try {
    await client.connect();
  } catch {
    await client.close().catch(() => undefined);
    t.skip('no MongoDB on this computer');
    return;
  }
  const lite = new PGlite();
  const db: Db = {
    async query(text, params) {
      const result = await lite.query(text, params as any[]);
      return { rows: result.rows as any[], rowCount: result.affectedRows ?? result.rows.length };
    },
    async exec(sql) {
      await lite.exec(sql);
    },
  };
  const source = client.db();
  try {
    const blogs = Array.from({ length: 450 }, (_, i) => ({
      _id: new ObjectId(), title: `Post ${i} "quoted" \\ back`, slug: `post-${i}`, fullContent: `<p>Text ${i} with ünïcödé and 'quotes'</p>\n<p>line two</p>`,
      views: i, rating: i / 7, featured: i % 2 === 0, tags: ['a', 'b'], backlinks: [{ text: 'Home', url: 'https://greatodeal.example' }],
      date: new Date(Date.UTC(2025, 0, 1 + (i % 300), 8, 0, i % 60, i % 2 ? 250 : 0)), missing: null, nested: { deep: { list: [1, 2, { x: new ObjectId() }] } },
    }));
    await source.collection('blogs').insertMany(blogs);
    await source.collection('contacts').insertMany([
      { _id: new ObjectId(), fullName: 'Ann Able', email: 'ann@shop.example', createdAt: new Date('2024-02-29T23:59:59.999Z'), emailOpens: 0 },
      { _id: 'a-text-id' as any, fullName: 'Bob Baker', email: 'bob@bakery.example', createdAt: new Date('1999-12-31T00:00:00Z') },
    ]);
    await source.createCollection('empty');

    const lines: string[] = [];
    const report = await copyFromMongo(source as any, () => db, (line) => lines.push(line));
    assert.deepEqual(report, [
      { collection: 'blogs', inMongo: 450, inPostgres: 450 },
      { collection: 'contacts', inMongo: 2, inPostgres: 2 },
      { collection: 'empty', inMongo: 0, inPostgres: 0 },
    ]);
    assert.deepEqual(incomplete(report), []);
    assert.equal(lines.length, 3);

    // Every document reads back the same, ids and dates included.
    const store = new PgDocDatabase(() => db);
    const copied = await store.collection('blogs').find({}, { sort: { _id: 1 } }).toArray();
    const original = await source.collection('blogs').find({}).sort({ _id: 1 }).toArray();
    assert.equal(copied.length, 450);
    for (let i = 0; i < original.length; i++) same(copied[i], original[i]);
    assert.ok(copied[0]._id instanceof ObjectId);
    assert.ok(copied[0].date instanceof Date);
    same(await store.collection('blogs').findOne({ _id: blogs[77]._id }), blogs[77]);
    same(await store.collection('blogs').findOne({ slug: 'post-77' }), blogs[77]);
    same((await store.collection('contacts').findOne({ _id: 'a-text-id' }))?.fullName, 'Bob Baker');

    // Copying again changes nothing and loses nothing.
    await store.collection('blogs').updateOne({ slug: 'post-5' }, { $set: { title: 'Edited on the new side' } });
    await store.collection('blogs').insertOne({ title: 'Written on the new side', slug: 'new-side' });
    await source.collection('blogs').updateOne({ slug: 'post-6' }, { $set: { title: 'Edited on the old side' } });
    const again = await copyFromMongo(source as any, () => db);
    assert.deepEqual(again[0], { collection: 'blogs', inMongo: 450, inPostgres: 451 });
    assert.equal((await store.collection('blogs').findOne({ slug: 'post-5' }))?.title, 'Edited on the new side');
    assert.equal((await store.collection('blogs').findOne({ slug: 'post-6' }))?.title, 'Edited on the old side');
    assert.equal((await store.collection('blogs').findOne({ slug: 'new-side' }))?.title, 'Written on the new side');

    // MongoDB itself was only read (apart from the one edit this test made).
    assert.equal(await source.collection('blogs').countDocuments(), 450);
  } finally {
    await source.dropDatabase();
    await client.close();
    await lite.close();
  }
});
