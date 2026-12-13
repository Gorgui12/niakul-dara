import { describe, expect, it } from "vitest";
import { PgDatabase } from "./pg-database.js";
import type { SqlDatabase } from "./pg-tx.js";

describe("PgDatabase", () => {
  it("refuse une URL absente ou invalide sans ouvrir de connexion", () => {
    expect(() => new PgDatabase("")).toThrow(/DATABASE_URL manquant/);
    expect(() => new PgDatabase("pas une url")).toThrow(/DATABASE_URL invalide/);
  });

  it("implémente le contrat SqlDatabase (driver interchangeable avec PGlite)", async () => {
    const db: SqlDatabase = new PgDatabase("postgres://user:pass@localhost:5432/nakul");
    expect(typeof db.query).toBe("function");
    expect(typeof db.exec).toBe("function");
    expect(typeof db.transaction).toBe("function");
    await (db as PgDatabase).close();
  });
});
