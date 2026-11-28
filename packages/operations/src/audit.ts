import { createHash } from "node:crypto";

/**
 * Journal d'audit en ajout seul, chaîné par hachage (chaque entrée contient le hachage de la précédente).
 * Toute modification ou suppression d'une entrée passée est détectée par `verify()`.
 */
export interface AuditEntry {
  readonly seq: number;
  readonly at: number;
  readonly actor: string;
  readonly action: string;
  readonly subject: string;
  readonly detail: string;
  readonly prevHash: string;
  readonly hash: string;
}

export const GENESIS = "0".repeat(64);

export function digest(e: Omit<AuditEntry, "hash">): string {
  return createHash("sha256")
    .update(JSON.stringify([e.seq, e.at, e.actor, e.action, e.subject, e.detail, e.prevHash]))
    .digest("hex");
}

export class AuditLog {
  private readonly entries: AuditEntry[] = [];

  append(at: number, actor: string, action: string, subject: string, detail = ""): AuditEntry {
    const prevHash = this.entries.at(-1)?.hash ?? GENESIS;
    const base = { seq: this.entries.length + 1, at, actor, action, subject, detail, prevHash };
    const entry: AuditEntry = Object.freeze({ ...base, hash: digest(base) });
    this.entries.push(entry);
    return entry;
  }

  list(subject?: string): readonly AuditEntry[] {
    return subject === undefined ? this.entries : this.entries.filter((e) => e.subject === subject);
  }

  /** Vérifie l'intégrité de toute la chaîne. Retourne le numéro de la première entrée corrompue, ou null. */
  verify(entries: readonly AuditEntry[] = this.entries): number | null {
    return verifyChain(entries);
  }
}

/** Vérifie une chaîne d'entrées (mémoire ou relues depuis la base). */
export function verifyChain(entries: readonly AuditEntry[]): number | null {
  let prev = GENESIS;
  for (const e of entries) {
    const { hash, ...rest } = e;
    if (e.prevHash !== prev || digest(rest) !== hash) return e.seq;
    prev = hash;
  }
  return null;
}
