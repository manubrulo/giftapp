import type Database from 'better-sqlite3';
import type { Migration } from '../migrations.js';

export const managedProfilesMigration: Migration = {
  revision: '0006_managed_profiles',
  downRevision: '0005_gift_purchases',
  name: 'Add managed profile mode',
  up(db: Database.Database) {
    db.exec(`ALTER TABLE profiles ADD COLUMN is_managed INTEGER NOT NULL DEFAULT 0 CHECK (is_managed IN (0, 1))`);
  },
};
