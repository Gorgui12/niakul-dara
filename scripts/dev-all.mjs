// Lance l'API (mode test) et les trois applications. Ctrl+C arrête tout.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

// Secret partagé API <-> storefront pour l'invalidation du cache (généré à chaque lancement).
const REVALIDATE_SECRET = process.env.REVALIDATE_SECRET ?? randomBytes(16).toString("hex");

const procs = [
  ["api       ", "pnpm", ["exec", "tsx", "packages/api/src/dev.ts"], { REVALIDATE_SECRET, REVALIDATE_URL: "http://localhost:5173/api/revalidate" }],
  ["boutique  ", "pnpm", ["--filter", "@nakul/storefront", "dev"], { REVALIDATE_SECRET, API_URL: "http://localhost:3000" }],
  ["vendeur   ", "pnpm", ["--filter", "@nakul/seller", "dev"], {}],
  ["admin     ", "pnpm", ["--filter", "@nakul/admin", "dev"], {}],
  ["livreur   ", "pnpm", ["--filter", "@nakul/driver", "dev"], {}],
];
// `pnpm` est un script `.cmd` sous Windows : il faut passer par le shell (sinon ENOENT/EINVAL avec Node 22).
const shell = process.platform === "win32";
const children = procs.map(([name, cmd, args, env]) => {
  const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], shell, env: { ...process.env, ...env } });
  const tag = (s) => s.toString().split("\n").filter(Boolean).map((l) => `[${name}] ${l}`).join("\n") + "\n";
  p.stdout.on("data", (d) => process.stdout.write(tag(d)));
  p.stderr.on("data", (d) => process.stderr.write(tag(d)));
  p.on("exit", (code) => { if (!stopping) { console.error(`[${name}] arrêté (code ${code})`); stop(); } });
  return p;
});
let stopping = false;
function stop() { stopping = true; for (const c of children) c.kill("SIGTERM"); setTimeout(() => process.exit(0), 500); }
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log("\nBoutique  http://localhost:5173\nVendeur   http://localhost:5174\nAdmin     http://localhost:5175\nLivreur   http://localhost:5176\nAPI       http://localhost:3000/health\n");
