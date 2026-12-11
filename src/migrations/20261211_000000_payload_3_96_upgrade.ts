import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// Columns Payload 3.96 reads that 3.85 did not create. The list is not
// hand-guessed: both versions were pushed onto empty databases and their
// pg_dump outputs diffed.
//
// - users.reset_password_requested_at: Payload 3.90 throttles forgot-password.
// - media._objectkey: added by the cloud-storage plugin in 3.90. Like `prefix`,
//   it only exists in the config when BLOB_READ_WRITE_TOKEN is set.
//
// Must be applied BEFORE the 3.96 code is deployed: drizzle names every column
// in its SELECTs, so 3.96 on the old schema fails on any read of users or media.
// The other order is harmless (3.85 ignores two extra nullable columns).
//
// Deliberately left out: 3.94 also renames two over-long foreign keys on
// tournament_matches. No query uses those names, and dev `push` renames them by
// itself, so carrying it here would only add a way for this migration to fail.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reset_password_requested_at" timestamp(3) with time zone;
    ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "_objectkey" varchar;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "users" DROP COLUMN IF EXISTS "reset_password_requested_at";
    ALTER TABLE "media" DROP COLUMN IF EXISTS "_objectkey";
  `)
}
