import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PGlite } from "@electric-sql/pglite";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

/**
 * Applique les migrations dans l'ordre, une transaction par fichier. Une migration déjà appliquée
 * dont le contenu a changé est refusée (on n'édite jamais l'historique : on ajoute une migration).
 */
export async function migrate(db: PGlite, dir = DIR): Promise<string[]> {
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
      if (prior !== checksum) throw new Error(`Migration ${file} modifiée après application`);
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
