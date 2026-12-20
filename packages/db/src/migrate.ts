import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SqlDatabase } from "./pg-tx.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const LEGACY_CHECKSUMS: Record<string, readonly string[]> = {
  "008_marketplace.sql": [
    "b816e9c1d7293392b26415bfaa49fd7dc26c979d8e601813219d0e614487b8d5",
    "ff3cc302df8012ba45b68f05638373f3c0b1b938f47234048ea9fb0b195abef2",
    "3d128f21f699ec209f9293f2f6c08ccc9d05bbe24f7ad7b7b1a9190af945d420",
  ],
};

/**
 * Applique les migrations dans l'ordre, une transaction par fichier. Une migration déjà appliquée
 * dont le contenu a changé est refusée (on n'édite jamais l'historique : on ajoute une migration).
 */
export async function migrate(db: SqlDatabase, dir = DIR): Promise<string[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Map<string, string>();
  const rows = await db.query<{ name: string; checksum: string }>(`SELECT name, checksum FROM schema_migrations`);
  for (const r of rows.rows) applied.set(r.name, r.checksum);
  const done: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(dir, file), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const prior = applied.get(file);
    if (prior !== undefined) {
      if (prior !== checksum) {
        if (!LEGACY_CHECKSUMS[file]?.includes(prior)) throw new Error(`Migration ${file} modifiée après application`);
        await db.query(`UPDATE schema_migrations SET checksum = $1 WHERE name = $2`, [checksum, file]);
      }
      continue;
    }
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query(`INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)`, [file, checksum]);
    });
    done.push(file);
  }
  return done;
}
