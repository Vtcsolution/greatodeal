import mongoose from 'mongoose';
import { Aggregator, Query } from 'mingo';
import { Db } from '../config/pg';

/* eslint-disable @typescript-eslint/no-var-requires */
require('mingo/init/system'); // switches on every query and aggregation operator
const { updateObject } = require('mingo/updater') as { updateObject: (doc: any, update: any, arrayFilters?: any, condition?: any, options?: any) => string[] };

/**
 * Document storage on PostgreSQL.
 *
 * The site's models (blogs, contacts, admins, mailbox...) were written for
 * MongoDB. Instead of rewriting every one of them, their storage is swapped
 * underneath: each former MongoDB collection is one PostgreSQL table in the
 * "docs" schema, with one row per document:
 *
 *     docs."blogs" (id TEXT PRIMARY KEY, doc JSONB, body TEXT, rev INTEGER)
 *
 * This file gives such a table the same methods a MongoDB collection has
 * (find, insertOne, updateOne, aggregate...), so the models keep working
 * unchanged. Simple filters are turned into SQL; anything unusual is checked
 * in JavaScript by the "mingo" query engine, so results are always exact.
 *
 * Documents keep their ids and dates exactly: an ObjectId is stored as
 * {"$oid": "..."} and a date as {"$date": "..."} (MongoDB's own JSON format).
 */

const { EJSON, ObjectId } = mongoose.mongo.BSON;
const BSON = mongoose.mongo.BSON;

/**
 * What MongoDB itself would receive: mongoose hands over its own list and
 * sub-document objects, and this turns them into plain values the same way
 * the MongoDB driver does before sending.
 */
function wire<T>(value: T): T {
  if (value === null || value === undefined) return value;
  return BSON.deserialize(BSON.serialize({ v: value } as any, { ignoreUndefined: false })).v as T;
}

const SCHEMA = 'docs';
// "doc" is what PostgreSQL searches in; "body" is the same document as text, with its fields in their original order.
const COLUMNS = 'id TEXT PRIMARY KEY, doc JSONB NOT NULL, body TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1';
const MINGO = { idKey: '_id' } as any;

type Doc = Record<string, any>;

const toStored = (doc: Doc): string => JSON.stringify(EJSON.serialize(doc, { relaxed: true }));
const fromStored = (stored: any): Doc => EJSON.deserialize(stored, { relaxed: true }) as Doc;
const toJsonb = (value: unknown): string => JSON.stringify(EJSON.serialize({ v: value }, { relaxed: true }).v);

/** The text form of an _id, used as the table's primary key. */
export function idText(id: unknown): string {
  if (id && typeof id === 'object' && typeof (id as any).toHexString === 'function') return (id as any).toHexString();
  if (id instanceof Date) return id.toISOString();
  return String(id);
}

function tableName(collection: string): string {
  if (!/^[A-Za-z0-9_.-]{1,60}$/.test(collection)) throw new Error(`Invalid collection name: ${collection}`);
  return `${SCHEMA}."${collection}"`;
}

function duplicateKeyError(collection: string, err: any): Error {
  const index = String(err?.constraint || err?.detail || '');
  return Object.assign(new Error(`E11000 duplicate key error collection: ${collection} index: ${index}`), { name: 'MongoServerError', code: 11000, keyPattern: {}, keyValue: {} });
}
const isUniqueViolation = (err: any) => err && err.code === '23505';

/* ---------- turning a MongoDB filter into SQL ---------- */

interface Sql {
  text: string;
  /** False when the SQL is only a rough first cut and JavaScript must check each row. */
  exact: boolean;
}

const isPlainObject = (v: unknown): v is Doc => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const isAtom = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v instanceof Date || (!!v && typeof v === 'object' && (v as any)._bsontype === 'ObjectId');
const ROUGH: Sql = { text: 'TRUE', exact: false };
// Regular expressions that mean the same in JavaScript and in PostgreSQL.
// Anything with letter escapes (\d, \b...), a bare dot, look-arounds or character classes is left to JavaScript.
const simpleRegex = (source: string, flags: string) =>
  (flags === '' || flags === 'i') && !/\(\?|\\[A-Za-z0-9]|\[/.test(source.replace(/\\\[/g, '')) && !/\./.test(source.replace(/\\./g, ''));

class SqlBuilder {
  params: unknown[] = [];

  private param(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }

  private path(field: string): string {
    return `doc #> ${this.param(`{${field.split('.').map((p) => `"${p.replace(/["\\]/g, '\\$&')}"`).join(',')}}`)}::text[]`;
  }

  /** The field as a point in time, or NULL when it does not hold a date. */
  private dateOf(field: string): string {
    const p = `${this.param(`{"${field.replace(/["\\]/g, '\\$&')}","$date"}`)}::text[]`;
    return `(CASE WHEN jsonb_typeof(doc #> ${p}) = 'string' THEN (doc #>> ${p})::timestamptz END)`;
  }

  private equals(field: string, value: unknown): Sql {
    if (field === '_id' && isAtom(value)) return { text: `id = ${this.param(idText(value))}`, exact: true };
    if (field.includes('.')) return ROUGH; // could run through a list of sub-documents: let JavaScript decide
    if (value === null || value === undefined) {
      const p = this.path(field);
      return { text: `(${p} IS NULL OR ${p} = 'null'::jsonb)`, exact: true };
    }
    if (!isAtom(value)) return ROUGH;
    const p = this.path(field);
    const v = `${this.param(toJsonb(value))}::jsonb`;
    // A list field matches when it contains the value, as in MongoDB.
    return { text: `COALESCE(${p} = ${v} OR (jsonb_typeof(${p}) = 'array' AND ${p} @> jsonb_build_array(${v})), FALSE)`, exact: true };
  }

  private compare(field: string, op: string, value: unknown): Sql {
    if (field.includes('.')) return ROUGH;
    const sign = ({ $gt: '>', $gte: '>=', $lt: '<', $lte: '<=' } as Record<string, string>)[op];
    if (typeof value === 'number') {
      const p = this.path(field);
      return { text: `COALESCE(jsonb_typeof(${p}) = 'number' AND ${p} ${sign} ${this.param(toJsonb(value))}::jsonb, FALSE)`, exact: true };
    }
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return { text: `COALESCE(${this.dateOf(field)} ${sign} ${this.param(value.toISOString())}::timestamptz, FALSE)`, exact: true };
    }
    return ROUGH;
  }

  private regex(field: string, source: string, flags: string): Sql {
    if (field.includes('.') || !simpleRegex(source, flags)) return ROUGH;
    const p = this.path(field);
    return { text: `COALESCE(jsonb_typeof(${p}) = 'string' AND (${p} #>> '{}') ${flags === 'i' ? '~*' : '~'} ${this.param(source)}, FALSE)`, exact: true };
  }

  private field(field: string, condition: unknown): Sql {
    if (condition instanceof RegExp) return this.regex(field, condition.source, condition.flags);
    if (!isPlainObject(condition) || !Object.keys(condition).some((k) => k.startsWith('$'))) return this.equals(field, condition);

    const parts: Sql[] = [];
    for (const [op, value] of Object.entries(condition)) {
      if (op === '$eq') parts.push(this.equals(field, value));
      else if (op === '$ne') parts.push(this.not(this.equals(field, value)));
      else if (op === '$in' && Array.isArray(value)) parts.push(this.any(value.map((v) => (v instanceof RegExp ? this.regex(field, v.source, v.flags) : this.equals(field, v)))));
      else if (op === '$nin' && Array.isArray(value)) parts.push(this.not(this.any(value.map((v) => this.equals(field, v)))));
      else if (op === '$gt' || op === '$gte' || op === '$lt' || op === '$lte') parts.push(this.compare(field, op, value));
      else if (op === '$exists' && !field.includes('.')) parts.push({ text: `${this.path(field)} IS ${value ? 'NOT NULL' : 'NULL'}`, exact: true });
      else if (op === '$regex') {
        const source = value instanceof RegExp ? value.source : String(value);
        const flags = typeof condition.$options === 'string' ? condition.$options : value instanceof RegExp ? value.flags : '';
        parts.push(this.regex(field, source, flags));
      } else if (op === '$options') continue;
      else parts.push(ROUGH);
    }
    return this.all(parts);
  }

  // A rough part still keeps its SQL inside "TRUE OR (...)": it narrows nothing, but every value it
  // added stays used, so the numbers of the values ($1, $2...) still match what is sent.
  private not(inner: Sql): Sql {
    return inner.exact ? { text: `NOT (${inner.text})`, exact: true } : { text: `(TRUE OR (${inner.text}))`, exact: false };
  }

  private all(parts: Sql[]): Sql {
    if (parts.length === 0) return { text: 'TRUE', exact: true };
    // In an AND, the exact parts still narrow the rows down; the rest is left to JavaScript.
    return { text: parts.map((p) => `(${p.text})`).join(' AND '), exact: parts.every((p) => p.exact) };
  }

  private any(parts: Sql[]): Sql {
    if (parts.length === 0) return { text: 'FALSE', exact: true };
    const text = parts.map((p) => `(${p.text})`).join(' OR ');
    if (!parts.every((p) => p.exact)) return { text: `(TRUE OR ${text})`, exact: false };
    return { text, exact: true };
  }

  filter(filter: Doc | null | undefined): Sql {
    const parts: Sql[] = [];
    for (const [key, value] of Object.entries(filter || {})) {
      if (value === undefined && !key.startsWith('$')) {
        parts.push(this.equals(key, null));
      } else if (key === '$and' && Array.isArray(value)) parts.push(this.all(value.map((f) => this.filter(f))));
      else if (key === '$or' && Array.isArray(value)) parts.push(this.any(value.map((f) => this.filter(f))));
      else if (key === '$nor' && Array.isArray(value)) parts.push(this.not(this.any(value.map((f) => this.filter(f)))));
      else if (key.startsWith('$')) parts.push(ROUGH);
      else parts.push(this.field(key, value));
    }
    return this.all(parts);
  }

  /** ORDER BY for a MongoDB sort. Missing values come first going up and last going down, as in MongoDB. */
  order(sort: Doc | null | undefined): string {
    const keys = sortEntries(sort).map(([field, dir]) => {
      if (field === '_id') return `id ${dir < 0 ? 'DESC' : 'ASC'}`;
      const way = dir < 0 ? 'DESC NULLS LAST' : 'ASC NULLS FIRST';
      if (field.includes('.')) return `${this.path(field)} ${way}`;
      // Dates are ordered as points in time, everything else by its JSON value.
      return `${this.dateOf(field)} ${way}, ${this.path(field)} ${way}`;
    });
    return `ORDER BY ${[...keys, 'id ASC'].join(', ')}`;
  }
}

function sortEntries(sort: any): Array<[string, number]> {
  if (!sort) return [];
  const entries: Array<[string, any]> = sort instanceof Map ? [...sort.entries()] : Array.isArray(sort) ? sort : Object.entries(sort);
  return entries.map(([field, dir]) => [field, dir === -1 || dir === 'desc' || dir === 'descending' ? -1 : 1]);
}

/* ---------- cursors ---------- */

/** What find() and aggregate() return: a list that is loaded when first asked for. */
class ListCursor {
  private loaded: Promise<Doc[]> | null = null;
  private position = 0;

  constructor(private readonly load: () => Promise<Doc[]>) {}

  toArray(): Promise<Doc[]> {
    if (!this.loaded) this.loaded = this.load();
    return this.loaded;
  }

  async next(): Promise<Doc | null> {
    const list = await this.toArray();
    return this.position < list.length ? list[this.position++] : null;
  }

  tryNext() {
    return this.next();
  }

  async hasNext(): Promise<boolean> {
    return this.position < (await this.toArray()).length;
  }

  async close(): Promise<void> {
    /* nothing to release */
  }

  async *[Symbol.asyncIterator]() {
    for (const doc of await this.toArray()) yield doc;
  }

  // Options a caller may set on a real cursor; they have no meaning here.
  addCursorFlag() { return this; }
  batchSize() { return this; }
  maxTimeMS() { return this; }
  comment() { return this; }
  on() { return this; }
  once() { return this; }
}

/* ---------- one collection ---------- */

interface FindOptions {
  sort?: any;
  skip?: number;
  limit?: number;
  projection?: Doc;
}

interface Row {
  id: string;
  doc: Doc;
  rev: number;
}

export class PgCollection {
  readonly dbName = 'postgres';
  private ready: Promise<void> | null = null;

  constructor(readonly collectionName: string, private readonly getDb: () => Db, private readonly resolve: (name: string) => PgCollection) {}

  get namespace() {
    return `${this.dbName}.${this.collectionName}`;
  }

  private get table() {
    return tableName(this.collectionName);
  }

  /** Creates the table the first time the collection is used. */
  ensure(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        await this.getDb().query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
        await this.getDb().query(`CREATE TABLE IF NOT EXISTS ${this.table} (${COLUMNS})`);
      })().catch((err) => {
        this.ready = null;
        throw err;
      });
    }
    return this.ready;
  }

  /** The rows a filter matches, in order, as (id, document, revision). */
  private async rows(filter: Doc | null | undefined, options: FindOptions = {}): Promise<Row[]> {
    await this.ensure();
    filter = wire(filter);
    const sql = new SqlBuilder();
    const where = sql.filter(filter);
    const skip = Math.max(0, Number(options.skip) || 0);
    const limit = Math.max(0, Number(options.limit) || 0);

    if (where.exact) {
      // PostgreSQL does all of it: filter, order, skip and limit.
      const order = sql.order(options.sort);
      const page = `${limit ? ` LIMIT ${limit}` : ''}${skip ? ` OFFSET ${skip}` : ''}`;
      const { rows } = await this.getDb().query(`SELECT id, body, rev FROM ${this.table} WHERE ${where.text} ${order}${page}`, sql.params);
      return rows.map((r) => ({ id: r.id, doc: fromStored(JSON.parse(r.body)), rev: r.rev }));
    }

    // PostgreSQL narrows the rows down, JavaScript applies the full filter.
    const { rows } = await this.getDb().query(`SELECT id, body, rev FROM ${this.table} WHERE ${where.text} ORDER BY id`, sql.params);
    const byDoc = new Map<Doc, Row>();
    const docs = rows.map((r) => {
      const doc = fromStored(JSON.parse(r.body));
      byDoc.set(doc, { id: r.id, doc, rev: r.rev });
      return doc;
    });
    let cursor = new Query(filter || {}, MINGO).find<Doc>(docs);
    const order = sortEntries(options.sort);
    if (order.length > 0) cursor = cursor.sort(Object.fromEntries(order));
    if (skip) cursor = cursor.skip(skip);
    if (limit) cursor = cursor.limit(limit);
    return cursor.all().map((doc) => byDoc.get(doc) || { id: idText(doc._id), doc, rev: 0 });
  }

  private project(docs: Doc[], projection?: Doc): Doc[] {
    if (!projection || Object.keys(projection).length === 0) return docs;
    return new Query({}, MINGO).find<Doc>(docs, projection).all();
  }

  /* ----- reading ----- */

  find(filter?: Doc, options: FindOptions = {}): ListCursor {
    return new ListCursor(async () => this.project((await this.rows(filter, options)).map((r) => r.doc), options.projection));
  }

  async findOne(filter?: Doc, options: FindOptions = {}): Promise<Doc | null> {
    const rows = await this.rows(filter, { ...options, limit: 1 });
    return rows[0] ? this.project([rows[0].doc], options.projection)[0] : null;
  }

  async countDocuments(filter?: Doc, options: FindOptions = {}): Promise<number> {
    await this.ensure();
    filter = wire(filter);
    const sql = new SqlBuilder();
    const where = sql.filter(filter);
    if (where.exact && !options.skip && !options.limit) {
      return (await this.getDb().query(`SELECT count(*)::int AS n FROM ${this.table} WHERE ${where.text}`, sql.params)).rows[0].n;
    }
    return (await this.rows(filter, { skip: options.skip, limit: options.limit })).length;
  }

  async estimatedDocumentCount(): Promise<number> {
    return this.countDocuments({});
  }

  async distinct(key: string, filter?: Doc): Promise<unknown[]> {
    const seen = new Map<string, unknown>();
    for (const row of await this.rows(filter)) {
      const value = key.split('.').reduce<any>((v, part) => (v == null ? v : v[part]), row.doc);
      for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) seen.set(toJsonb(item), item);
    }
    return [...seen.values()];
  }

  aggregate(stages: Doc[] = []): ListCursor {
    return new ListCursor(async () => {
      const pipeline = wire(stages);
      for (const stage of pipeline) {
        if ('$out' in stage || '$merge' in stage) throw new Error('$out and $merge are not supported on PostgreSQL storage.');
      }
      // A leading $match is answered by PostgreSQL, so only the rows needed are loaded.
      const first = pipeline[0];
      const startsWithMatch = !!first && isPlainObject(first.$match);
      const input = (await this.rows(startsWithMatch ? first.$match : {})).map((r) => r.doc);

      // Other collections a $lookup joins with are loaded up front.
      const others = new Map<string, Doc[]>();
      const collect = async (stages: Doc[]) => {
        for (const stage of stages) {
          const from = stage.$lookup?.from || stage.$unionWith?.coll || (typeof stage.$unionWith === 'string' ? stage.$unionWith : null) || stage.$graphLookup?.from;
          if (typeof from === 'string' && !others.has(from)) others.set(from, await this.resolve(from).find({}).toArray());
          if (Array.isArray(stage.$lookup?.pipeline)) await collect(stage.$lookup.pipeline);
          if (stage.$facet) for (const sub of Object.values(stage.$facet)) await collect(sub as Doc[]);
        }
      };
      await collect(pipeline);

      const rest = startsWithMatch ? pipeline.slice(1) : pipeline;
      return new Aggregator(rest, { ...MINGO, collectionResolver: (name: string) => others.get(name) || [] }).run(input) as Doc[];
    });
  }

  /* ----- writing ----- */

  private async insertRow(doc: Doc): Promise<void> {
    if (doc._id === undefined || doc._id === null) doc._id = new ObjectId();
    try {
      await this.getDb().query(`INSERT INTO ${this.table} (id, doc, body) VALUES ($1, ($2::text)::jsonb, $2::text)`, [idText(doc._id), toStored(wire(doc))]);
    } catch (err) {
      if (isUniqueViolation(err)) throw duplicateKeyError(this.collectionName, err);
      throw err;
    }
  }

  async insertOne(doc: Doc) {
    await this.ensure();
    await this.insertRow(doc);
    return { acknowledged: true, insertedId: doc._id };
  }

  async insertMany(docs: Doc[]) {
    await this.ensure();
    const insertedIds: Record<number, unknown> = {};
    for (let i = 0; i < docs.length; i++) {
      await this.insertRow(docs[i]);
      insertedIds[i] = docs[i]._id;
    }
    return { acknowledged: true, insertedCount: docs.length, insertedIds };
  }

  /** The document as it is after `update` is applied. */
  private changed(doc: Doc, given: any, inserting: boolean, arrayFilters?: Doc[]): Doc {
    const update = wire(given);
    if (Array.isArray(update)) throw new Error('Update pipelines are not supported on PostgreSQL storage.');
    const operators = Object.keys(update || {}).filter((k) => k.startsWith('$'));
    if (operators.length === 0) return { ...update, _id: doc._id }; // a whole-document replacement
    const next = fromStored(JSON.parse(toStored(doc))); // work on a copy
    for (const op of operators) {
      if (op === '$setOnInsert') {
        if (inserting) updateObject(next, { $set: update.$setOnInsert } as any, arrayFilters as any, undefined, { cloneMode: 'none' } as any);
        continue;
      }
      if (!isPlainObject(update[op]) || Object.keys(update[op]).length === 0) continue;
      updateObject(next, { [op]: update[op] } as any, arrayFilters as any, undefined, { cloneMode: 'none' } as any);
    }
    next._id = doc._id;
    return next;
  }

  /** A new document built from the plain "field: value" parts of a filter, for an upsert. */
  private seedFromFilter(filter: Doc | null | undefined): Doc {
    const seed: Doc = {};
    for (const [key, value] of Object.entries(wire(filter) || {})) {
      if (key.startsWith('$') || key.includes('.')) continue;
      if (isPlainObject(value) && Object.keys(value).some((k) => k.startsWith('$'))) {
        if ('$eq' in value) seed[key] = value.$eq;
        continue;
      }
      if (!(value instanceof RegExp) && value !== undefined) seed[key] = value;
    }
    return seed;
  }

  /**
   * Saves a changed document, but only if nobody else changed it in between
   * (the row's revision number must still be the same). Returns false when
   * the row was changed or removed meanwhile.
   */
  private async store(row: Row, next: Doc): Promise<boolean> {
    try {
      const { rowCount } = await this.getDb().query(`UPDATE ${this.table} SET doc = ($1::text)::jsonb, body = $1::text, rev = rev + 1 WHERE id = $2 AND rev = $3`, [toStored(next), row.id, row.rev]);
      return rowCount === 1;
    } catch (err) {
      if (isUniqueViolation(err)) throw duplicateKeyError(this.collectionName, err);
      throw err;
    }
  }

  /** Applies an update to one row, trying again if another request changed the row at the same moment. */
  private async updateRow(row: Row, filter: Doc | null | undefined, update: any, arrayFilters?: Doc[]): Promise<{ before: Doc; after: Doc; modified: boolean } | null> {
    let current: Row | undefined = row;
    for (let attempt = 0; attempt < 8 && current; attempt++) {
      const after = this.changed(current.doc, update, false, arrayFilters);
      if (toStored(after) === toStored(current.doc)) return { before: current.doc, after, modified: false };
      if (await this.store(current, after)) return { before: current.doc, after, modified: true };
      // Changed meanwhile: read it again, and only go on if it still matches.
      current = (await this.rows({ $and: [{ _id: row.doc._id }, filter || {}] }, { limit: 1 }))[0];
    }
    return null;
  }

  private async upsert(filter: Doc | null | undefined, update: any): Promise<Doc> {
    const seed = this.seedFromFilter(filter);
    if (seed._id === undefined) seed._id = isPlainObject(update) && update._id !== undefined ? update._id : new ObjectId();
    const doc = this.changed(seed, update, true);
    await this.insertRow(doc);
    return doc;
  }

  private async updateAny(filter: Doc | undefined, update: any, options: any, many: boolean) {
    const result = { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null as unknown };
    const rows = await this.rows(filter, many ? {} : { limit: 1, sort: options?.sort });
    for (const row of rows) {
      const done = await this.updateRow(row, filter, update, options?.arrayFilters);
      if (!done) continue;
      result.matchedCount += 1;
      if (done.modified) result.modifiedCount += 1;
    }
    if (rows.length === 0 && options?.upsert) {
      const doc = await this.upsert(filter, update);
      result.upsertedCount = 1;
      result.upsertedId = doc._id;
    }
    return result;
  }

  updateOne(filter?: Doc, update?: any, options?: any) {
    return this.updateAny(filter, update, options, false);
  }

  updateMany(filter?: Doc, update?: any, options?: any) {
    return this.updateAny(filter, update, options, true);
  }

  replaceOne(filter?: Doc, replacement?: Doc, options?: any) {
    const plain = Object.fromEntries(Object.entries(replacement || {}).filter(([k]) => !k.startsWith('$')));
    return this.updateAny(filter, plain, options, false);
  }

  private async deleteAny(filter: Doc | undefined, many: boolean) {
    const rows = await this.rows(filter, many ? {} : { limit: 1 });
    if (rows.length === 0) return { acknowledged: true, deletedCount: 0 };
    const { rowCount } = await this.getDb().query(`DELETE FROM ${this.table} WHERE id = ANY($1::text[])`, [rows.map((r) => r.id)]);
    return { acknowledged: true, deletedCount: rowCount };
  }

  deleteOne(filter?: Doc) {
    return this.deleteAny(filter, false);
  }

  deleteMany(filter?: Doc) {
    return this.deleteAny(filter, true);
  }

  private wrap(value: Doc | null, options: any, info: Doc) {
    return options?.includeResultMetadata ? { value, ok: 1, lastErrorObject: info } : value;
  }

  async findOneAndUpdate(filter?: Doc, update?: any, options: any = {}) {
    const wantAfter = options.returnDocument === 'after' || options.returnOriginal === false || options.new === true;
    const row = (await this.rows(filter, { limit: 1, sort: options.sort }))[0];
    if (row) {
      const done = await this.updateRow(row, filter, update, options.arrayFilters);
      if (done) {
        const doc = this.project([wantAfter ? done.after : done.before], options.projection)[0];
        return this.wrap(doc, options, { n: 1, updatedExisting: true });
      }
    }
    if (options.upsert) {
      const doc = await this.upsert(filter, update);
      return this.wrap(wantAfter ? this.project([doc], options.projection)[0] : null, options, { n: 1, updatedExisting: false, upserted: doc._id });
    }
    return this.wrap(null, options, { n: 0, updatedExisting: false });
  }

  findOneAndReplace(filter?: Doc, replacement?: Doc, options: any = {}) {
    const plain = Object.fromEntries(Object.entries(replacement || {}).filter(([k]) => !k.startsWith('$')));
    return this.findOneAndUpdate(filter, plain, options);
  }

  async findOneAndDelete(filter?: Doc, options: any = {}) {
    const row = (await this.rows(filter, { limit: 1, sort: options.sort }))[0];
    if (!row) return this.wrap(null, options, { n: 0 });
    await this.getDb().query(`DELETE FROM ${this.table} WHERE id = $1`, [row.id]);
    return this.wrap(this.project([row.doc], options.projection)[0], options, { n: 1 });
  }

  async bulkWrite(operations: Doc[] = []) {
    const result = {
      ok: 1, insertedCount: 0, matchedCount: 0, modifiedCount: 0, deletedCount: 0, upsertedCount: 0,
      insertedIds: {} as Record<number, unknown>, upsertedIds: {} as Record<number, unknown>,
      isOk: () => true, hasWriteErrors: () => false, getWriteErrors: () => [], getWriteErrorCount: () => 0,
    };
    for (let i = 0; i < operations.length; i++) {
      const op = operations[i];
      if (op.insertOne) {
        const doc = op.insertOne.document || op.insertOne;
        await this.insertOne(doc);
        result.insertedCount += 1;
        result.insertedIds[i] = doc._id;
      } else if (op.updateOne || op.updateMany || op.replaceOne) {
        const spec = op.updateOne || op.updateMany || op.replaceOne;
        const r = op.replaceOne ? await this.replaceOne(spec.filter, spec.replacement, spec) : await this.updateAny(spec.filter, spec.update, spec, !!op.updateMany);
        result.matchedCount += r.matchedCount;
        result.modifiedCount += r.modifiedCount;
        result.upsertedCount += r.upsertedCount;
        if (r.upsertedCount) result.upsertedIds[i] = r.upsertedId;
      } else if (op.deleteOne || op.deleteMany) {
        result.deletedCount += (await this.deleteAny((op.deleteOne || op.deleteMany).filter, !!op.deleteMany)).deletedCount;
      }
    }
    return result;
  }

  /* ----- indexes ----- */

  /**
   * A unique index becomes a real PostgreSQL unique index, so two documents
   * can never share that value. Other indexes become ordinary indexes.
   */
  async createIndex(spec: Doc, options: any = {}): Promise<string> {
    await this.ensure();
    const fields = Object.keys(spec || {});
    const name = String(options.name || fields.map((f) => `${f}_${spec[f]}`).join('_'));
    if (fields.length === 0 || fields.some((f) => f === '_id' || typeof spec[f] !== 'number' || !/^[A-Za-z0-9_.]+$/.test(f))) return name;
    if (options.partialFilterExpression) return name; // not used by this project's models
    const column = (f: string) => `(doc #> '{${f.split('.').join(',')}}')`;
    const indexName = `${this.collectionName}_${name}`.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60);
    // A missing value never clashes with another missing value, in MongoDB "sparse" indexes and here.
    const sql = `CREATE ${options.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS "${indexName}" ON ${this.table} (${fields.map(column).join(', ')})`;
    try {
      await this.getDb().query(sql);
    } catch (err: any) {
      console.error(`Could not create index ${indexName}:`, err?.message || err);
    }
    return name;
  }

  async createIndexes(specs: Doc[] = []): Promise<string[]> {
    const names: string[] = [];
    for (const s of specs) names.push(await this.createIndex(s.key, s));
    return names;
  }

  listIndexes() {
    return new ListCursor(async () => [{ v: 2, key: { _id: 1 }, name: '_id_' }]);
  }

  async indexes() {
    return this.listIndexes().toArray();
  }

  async dropIndex() {
    return {};
  }

  async dropIndexes() {
    return true;
  }

  async drop(): Promise<boolean> {
    await this.getDb().query(`DROP TABLE IF EXISTS ${this.table}`);
    this.ready = null;
    return true;
  }
}

/* ---------- the database ---------- */

/** Stands in for a MongoDB database object: hands out collections that live in PostgreSQL. */
export class PgDocDatabase {
  readonly databaseName = 'postgres';
  private readonly collections = new Map<string, PgCollection>();

  constructor(private readonly getDb: () => Db) {}

  collection(name: string): PgCollection {
    let found = this.collections.get(name);
    if (!found) {
      found = new PgCollection(name, this.getDb, (other) => this.collection(other));
      this.collections.set(name, found);
    }
    return found;
  }

  async createCollection(name: string): Promise<PgCollection> {
    const collection = this.collection(name);
    await collection.ensure();
    return collection;
  }

  listCollections() {
    return new ListCursor(async () => {
      const { rows } = await this.getDb().query('SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name', [SCHEMA]);
      return rows.map((r) => ({ name: r.table_name, type: 'collection' }));
    });
  }

  async dropCollection(name: string): Promise<boolean> {
    return this.collection(name).drop();
  }

  /** Checks that PostgreSQL answers and that the "docs" schema is there. */
  async ping(): Promise<void> {
    await this.getDb().query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
  }
}

/**
 * Writes documents straight into a collection's table. Used by the data copy
 * from MongoDB. A document that is already here is refreshed, unless it has
 * been changed on the PostgreSQL side since (then the newer one here is kept).
 */
export async function putDocuments(getDb: () => Db, collection: string, docs: Doc[]): Promise<void> {
  if (docs.length === 0) return;
  const table = tableName(collection);
  await getDb().query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
  await getDb().query(`CREATE TABLE IF NOT EXISTS ${table} (${COLUMNS})`);
  const values: string[] = [];
  const params: unknown[] = [];
  // If a batch holds the same id twice, the last one wins (PostgreSQL refuses a batch that touches a row twice).
  const unique = new Map(docs.map((d) => [idText(d._id), d]));
  for (const [id, doc] of unique) {
    params.push(id, toStored(doc));
    values.push(`($${params.length - 1}, ($${params.length}::text)::jsonb, $${params.length}::text)`);
  }
  await getDb().query(`INSERT INTO ${table} (id, doc, body) VALUES ${values.join(', ')} ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc, body = EXCLUDED.body WHERE ${table}.rev = 1`, params);
}
