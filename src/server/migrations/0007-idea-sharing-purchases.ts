import type Database from 'better-sqlite3';
import type { Migration } from '../migrations.js';

export const ideaSharingPurchasesMigration: Migration = {
  revision: '0007_idea_sharing_purchases',
  downRevision: '0006_managed_profiles',
  name: 'Add shared gift ideas and their reservations and purchases',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE gift_ideas ADD COLUMN deleted_at TEXT;
      ALTER TABLE gift_ideas ADD COLUMN deleted_by_owner_name TEXT;
      ALTER TABLE notifications ADD COLUMN entity_type TEXT NOT NULL DEFAULT 'wish'
        CHECK (entity_type IN ('wish', 'idea'));

      CREATE TABLE idea_shares (
        idea_id INTEGER NOT NULL REFERENCES gift_ideas(id) ON DELETE CASCADE,
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (idea_id, profile_id)
      );
      CREATE INDEX idea_shares_profile_idea_idx ON idea_shares(profile_id, idea_id);

      CREATE TABLE idea_claims (
        idea_id INTEGER PRIMARY KEY REFERENCES gift_ideas(id) ON DELETE CASCADE,
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE idea_purchases (
        id INTEGER PRIMARY KEY,
        idea_id INTEGER UNIQUE REFERENCES gift_ideas(id) ON DELETE SET NULL,
        buyer_profile_id INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
        recipient_profile_id INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
        buyer_name TEXT NOT NULL,
        buyer_avatar TEXT NOT NULL,
        title TEXT NOT NULL,
        recipient_name TEXT NOT NULL,
        idea_creator_name TEXT NOT NULL,
        purchased_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX idea_claims_profile_idx ON idea_claims(profile_id);
      CREATE INDEX idea_purchases_buyer_idx ON idea_purchases(buyer_profile_id, purchased_at DESC);
    `);
  },
};
