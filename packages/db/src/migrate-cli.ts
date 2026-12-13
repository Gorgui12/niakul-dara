import { PgDatabase } from "./pg-database.js";
import { migrate } from "./migrate.js";

/**
 * Applique les migrations sur la base pointée par `DATABASE_URL`.
 * Utiliser la chaîne DIRECTE (non poolée) : `pnpm db:migrate`.
 * À exécuter une seule fois par déploiement (CI ou tâche manuelle), pas à chaque cold start serverless.
 */
async function main(): Promise<void> {
  const url = process.env["DATABASE_URL"]?.trim();
  if (!url) throw new Error("DATABASE_URL manquant (préférer la chaîne directe, non poolée)");
  const db = new PgDatabase(url, { max: 1, applicationName: "nakul-migrate" });
  try {
    const applied = await migrate(db);
    console.log(applied.length > 0 ? `Migrations appliquées : ${applied.join(", ")}` : "Aucune migration à appliquer");
  } finally {
    await db.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
