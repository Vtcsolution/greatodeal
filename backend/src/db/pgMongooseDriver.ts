import { Db } from '../config/pg';
import { PgDocDatabase } from './pgDocStore';

/**
 * Makes mongoose keep its data in PostgreSQL.
 *
 * Mongoose talks to its database through a "driver". This is a driver whose
 * collections are PostgreSQL tables (see pgDocStore.ts). Everything above it,
 * the models, validation, hooks and the controllers, stays as it was.
 *
 * Use:  mongoose.setDriver(pgDriver(() => db()));  await mongoose.connect('postgres');
 */

/* eslint-disable @typescript-eslint/no-var-requires */
const native = require('mongoose/lib/drivers/node-mongodb-native');
const STATES = require('mongoose/lib/connectionState');

export function pgDriver(getDb: () => Db) {
  class PgConnection extends native.Connection {
    async createClient(uri: string) {
      const self = this as any;
      self.readyState = STATES.connecting;
      self._connectionString = uri;
      const database = new PgDocDatabase(getDb);
      try {
        await database.ping();
      } catch (err) {
        self.readyState = STATES.disconnected;
        throw err;
      }
      self.db = database;
      // What mongoose expects of a client: it can be closed, and it hands out the database.
      self.client = {
        db: () => database,
        close: async () => undefined,
        on: () => undefined,
        setMaxListeners: () => undefined,
        startSession: () => {
          throw new Error('Sessions and transactions are not available on PostgreSQL storage.');
        },
      };
      self.name = database.databaseName;
      self.host = 'postgres';
      self.readyState = STATES.connected;
      self.onOpen();
      return this;
    }

    async doClose() {
      return this;
    }
  }

  return { ...native, Connection: PgConnection };
}
