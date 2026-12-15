/**
 * Re-encrypts passport numbers and WhatsApp Cloud API credentials (access token,
 * app secret) that were stored with an older PII key.
 *
 * Usage (see SETUP.md → "PII encryption key: setup & rotation"):
 *   1. Generate a new key and set it as PII_ENCRYPTION_KEY with a HIGHER version,
 *      e.g. v2:<base64>. Move the old key to PII_ENCRYPTION_PREVIOUS_KEYS (v1:<base64>).
 *   2. Deploy (the app now encrypts with v2 and can still decrypt v1).
 *   3. Run:   npx tsx scripts/rotate-pii-key.ts --dry-run
 *             npx tsx scripts/rotate-pii-key.ts
 *   4. When it reports 0 remaining, remove the old key from PII_ENCRYPTION_PREVIOUS_KEYS.
 *
 * Never prints decrypted values. Runs in RLS system mode, in small transactions.
 */
import "dotenv/config";
import pg from "pg";
import { currentPiiKeyVersion, decryptPii, encryptPii, passportAad, whatsappSecretAad, whatsappTokenAad } from "../src/lib/security/pii-crypto";

const BATCH = 200;
const dryRun = process.argv.includes("--dry-run");

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const current = currentPiiKeyVersion();
  const client = new pg.Client({ connectionString: url });
  await client.connect();

  let rotated = 0;
  let failed = 0;
  try {
    for (;;) {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.rls_mode', 'system', true)");
      const { rows } = await client.query<{ studentId: string; agencyId: string; numberCiphertext: string; keyVersion: number }>(
        `SELECT "studentId", "agencyId", "numberCiphertext", "keyVersion" FROM "StudentPassport"
         WHERE "keyVersion" <> $1 ORDER BY "studentId" LIMIT $2 FOR UPDATE SKIP LOCKED`,
        [current, BATCH],
      );
      if (dryRun) {
        // Count INSIDE the system-mode transaction: outside it, RLS default-deny
        // would silently return 0 and the dry run would always say "nothing to do".
        const { rows: c } = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM "StudentPassport" WHERE "keyVersion" <> $1`, [current]);
        await client.query("ROLLBACK");
        console.log(`[dry-run] ${c[0]?.n ?? 0} passport record(s) would be re-encrypted to key v${current}.`);
        break;
      }
      if (rows.length === 0) {
        await client.query("ROLLBACK");
        break;
      }
      for (const row of rows) {
        const aad = passportAad(row.agencyId, row.studentId);
        try {
          const plain = decryptPii(row.numberCiphertext, aad);
          const { ciphertext, keyVersion } = encryptPii(plain, aad);
          await client.query(`UPDATE "StudentPassport" SET "numberCiphertext" = $1, "keyVersion" = $2, "updatedAt" = now() WHERE "studentId" = $3::uuid`, [ciphertext, keyVersion, row.studentId]);
          rotated++;
        } catch {
          // Missing old key or tampered value — leave untouched and report (ids only).
          failed++;
          console.error(`Could not re-encrypt passport for student ${row.studentId} (key v${row.keyVersion}).`);
        }
      }
      await client.query("COMMIT");
      if (failed > 0 && rows.length === failed) break; // avoid looping on rows we cannot decrypt
    }
  } finally {
    await client.end();
  }
  if (!dryRun) console.log(`Re-encrypted ${rotated} passport record(s) to key v${current}. Failed: ${failed}.`);
  const wa = await rotateWhatsApp(url, current);
  if (failed > 0 || wa.failed > 0) process.exitCode = 1;
}

/** WhatsApp credentials (one row per agency; the key version is the ciphertext's "vN:" prefix). */
async function rotateWhatsApp(url: string, current: number) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const prefix = `v${current}:`;
  let rotated = 0;
  let failed = 0;
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.rls_mode', 'system', true)");
    const { rows } = await client.query<{ agencyId: string; accessTokenCiphertext: string; appSecretCiphertext: string }>(
      `SELECT "agencyId", "accessTokenCiphertext", "appSecretCiphertext" FROM "WhatsAppConfiguration"
       WHERE NOT starts_with("accessTokenCiphertext", $1) OR NOT starts_with("appSecretCiphertext", $1) FOR UPDATE`,
      [prefix],
    );
    if (dryRun) {
      await client.query("ROLLBACK");
      console.log(`[dry-run] ${rows.length} WhatsApp configuration(s) would be re-encrypted to key v${current}.`);
      return { rotated, failed };
    }
    for (const row of rows) {
      try {
        const token = encryptPii(decryptPii(row.accessTokenCiphertext, whatsappTokenAad(row.agencyId)), whatsappTokenAad(row.agencyId)).ciphertext;
        const secret = encryptPii(decryptPii(row.appSecretCiphertext, whatsappSecretAad(row.agencyId)), whatsappSecretAad(row.agencyId)).ciphertext;
        await client.query(`UPDATE "WhatsAppConfiguration" SET "accessTokenCiphertext" = $1, "appSecretCiphertext" = $2, "updatedAt" = now() WHERE "agencyId" = $3::uuid`, [token, secret, row.agencyId]);
        rotated++;
      } catch {
        failed++;
        console.error(`Could not re-encrypt WhatsApp credentials for agency ${row.agencyId}.`);
      }
    }
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
  console.log(`Re-encrypted ${rotated} WhatsApp configuration(s) to key v${current}. Failed: ${failed}.`);
  return { rotated, failed };
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
