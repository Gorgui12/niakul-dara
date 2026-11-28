import { OperationsCenter, fromPaymentAnomaly, fromReconciliationGap, fromShipmentAnomaly, type CaseRecord, type Operator, type Role } from "../src/index.js";

// Horloge simulée : le bouton « avancer » montre l'escalade SLA sans attendre.
let clock = Date.UTC(2026, 9, 11, 8, 0, 0);
const ops = new OperationsCenter(() => clock);
const PEOPLE: Record<string, Operator> = {
  awa: { id: "awa", role: "SUPPORT" }, moussa: { id: "moussa", role: "FINANCE" }, fatou: { id: "fatou", role: "FINANCE" }, admin: { id: "admin", role: "ADMIN" },
};
let me: Operator = PEOPLE["moussa"]!;
let sel: string | null = null;
let flash = "";

// Données d'exemple (fictives) pour montrer la file.
ops.ingest(fromPaymentAnomaly({ id: "an-101", kind: "AMOUNT_MISMATCH", detail: "Notification de 1 000 FCFA reçue pour une commande de 100 000 FCFA" }, "CMD-2041", 100_000));
ops.ingest(fromPaymentAnomaly({ id: "an-102", kind: "LATE_SUCCESS_AFTER_EXPIRY", detail: "Paiement confirmé 6 min après l'expiration de la facture" }, "CMD-2044", 45_000));
ops.ingest(fromShipmentAnomaly({ id: "sh-31", kind: "DELIVERY_CODE_INVALID", detail: "Code de livraison refusé 3 fois pour l'envoi LP-88213" }, "CMD-2039"));
ops.ingest(fromShipmentAnomaly({ id: "sh-32", kind: "UNKNOWN_SHIPMENT", detail: "Suivi reçu pour un numéro inconnu : LP-99001" }));
ops.ingest(fromReconciliationGap({ orderId: "CMD-2030", detail: "Payé 60 000 FCFA côté prestataire, 0 au registre", amountMinor: 60_000 }));
ops.openRecovery({ orderId: "CMD-2012", sellerId: "vendeur-17", shortfallMinor: 250_000, reference: "rec-1" });

const $ = (id: string) => document.getElementById(id)!;
const fmt = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/ /g, " ") + " FCFA";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const hours = (ms: number) => (ms >= 0 ? `${Math.floor(ms / 3_600_000)} h ${Math.floor((ms % 3_600_000) / 60_000)} min` : `en retard de ${Math.ceil(-ms / 3_600_000)} h`);
const STATUS: Record<string, string> = { OPEN: "À prendre", IN_PROGRESS: "En cours", WAITING: "En attente", PENDING_APPROVAL: "À approuver", RESOLVED: "Résolu" };
const SRC: Record<string, string> = { PAYMENT: "Paiement", SHIPMENT: "Livraison", RETURN: "Retour", DISPUTE: "Litige", RECONCILIATION: "Réconciliation", RECOVERY: "Recouvrement" };
const KIND: Record<string, string> = { AMOUNT_MISMATCH: "Montant différent", LATE_SUCCESS_AFTER_EXPIRY: "Paiement tardif", DELIVERY_CODE_INVALID: "Code de livraison refusé", UNKNOWN_SHIPMENT: "Colis inconnu", RECONCILIATION_GAP: "Écart de réconciliation", SELLER_RECOVERY_REQUIRED: "Recouvrement vendeur" };

function render() {
  const q = ops.queue(me);
  const d = ops.dashboard();
  $("kpis").innerHTML = [["Ouverts", d.open], ["P1", d.bySeverity.P1], ["En retard", d.overdue], ["Enjeu", fmt(d.amountAtStakeMinor)], ["Plus ancien", d.open ? hours(d.oldestOpenAgeMs) : "—"]]
    .map(([k, v]) => `<div class="kpi"><span>${k}</span><b>${v}</b></div>`).join("");
  $("clock").textContent = new Date(clock).toLocaleString("fr-FR", { timeZone: "Africa/Dakar", dateStyle: "short", timeStyle: "short" });
  $("queue").innerHTML = q.length === 0 ? `<li class="empty">Rien à traiter pour le rôle ${me.role}.</li>` : q.map((c) => row(c)).join("");
  const c = sel ? ops.get(sel) : undefined;
  $("detail").innerHTML = c ? detail(c) : `<p class="muted">Choisissez un cas dans la file.</p>`;
  $("flash").textContent = flash; flash = "";
  const v = ops.audit.verify();
  $("audit").textContent = v === null ? `Journal intact (${ops.audit.list().length} entrées)` : `Journal corrompu à l'entrée ${v}`;
}
function row(c: CaseRecord) {
  const left = c.dueAt - clock;
  return `<li><button class="case ${c.severity.toLowerCase()} ${sel === c.id ? "on" : ""}" data-sel="${esc(c.id)}">
    <span class="sev">${c.severity}</span><span class="t"><b>${KIND[c.kind] ?? c.kind}</b><small>${SRC[c.source]}${c.orderId ? " · " + esc(c.orderId) : ""}${c.amountAtStakeMinor ? " · " + fmt(c.amountAtStakeMinor) : ""}</small></span>
    <span class="st"><i>${STATUS[c.status]}</i><small class="${left < 0 ? "late" : ""}">${hours(left)}</small></span></button></li>`;
}
function detail(c: CaseRecord) {
  const mine = c.assignee === me.id;
  const logs = ops.audit.list(c.id).map((e) => `<li><span>${new Date(e.at).toLocaleTimeString("fr-FR", { timeZone: "Africa/Dakar", hour: "2-digit", minute: "2-digit" })}</span> ${esc(e.actor)} · ${e.action}${e.detail ? " : " + esc(e.detail) : ""}</li>`).join("");
  let actions = "";
  if (c.status === "OPEN") actions = `<button class="pri" data-act="claim">Prendre ce cas</button>`;
  else if (c.status === "PENDING_APPROVAL") actions = `<p>Résolution proposée par <b>${esc(c.resolution!.by)}</b> : « ${esc(c.resolution!.code)} », ${esc(c.resolution!.note)}</p><button class="pri" data-act="approve">Approuver</button><button data-act="reject">Refuser</button>`;
  else if (mine && c.status !== "RESOLVED") actions = `<label>Code <input id="code" value="RESOLU"></label><label>Note de résolution <textarea id="note" rows="2" placeholder="Ce qui a été fait et pourquoi"></textarea></label><div class="row"><button class="pri" data-act="resolve">Résoudre</button><button data-act="wait">Mettre en attente</button><button data-act="release">Rendre</button></div>`;
  else if (c.status === "RESOLVED") actions = `<p class="ok">Résolu par ${esc(c.resolution!.by)}${c.resolution!.approvedBy ? ", approuvé par " + esc(c.resolution!.approvedBy) : ""}.</p>`;
  else actions = `<p class="muted">Pris par ${esc(c.assignee ?? "?")}.</p>`;
  return `<h3>${KIND[c.kind] ?? c.kind}</h3><p>${esc(c.detail)}</p>
    <dl><dt>Gravité</dt><dd>${c.severity}${c.escalationLevel ? ` (escaladé ×${c.escalationLevel})` : ""}</dd><dt>Statut</dt><dd>${STATUS[c.status]}</dd><dt>Responsable</dt><dd>${esc(c.assignee ?? "—")}</dd></dl>
    <div class="actions">${actions}</div><h4>Historique</h4><ul class="log">${logs}</ul>`;
}
function run(r: ReturnType<OperationsCenter["claim"]>) { if (!r.ok) flash = r.message; render(); }

document.addEventListener("click", (e) => {
  const t = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null;
  if (!t) return;
  if (t.dataset.sel) { sel = t.dataset.sel; render(); return; }
  if (t.id === "adv") { clock += 6 * 3_600_000; const n = ops.escalateOverdue().length; flash = n ? `${n} cas escaladé(s)` : "Aucune escalade"; render(); return; }
  const a = t.dataset.act; if (!a || !sel) return;
  const code = (document.getElementById("code") as HTMLInputElement | null)?.value ?? "";
  const note = (document.getElementById("note") as HTMLTextAreaElement | null)?.value ?? "";
  if (a === "claim") run(ops.claim(sel, me));
  if (a === "release") run(ops.release(sel, me));
  if (a === "wait") run(ops.wait(sel, me, note));
  if (a === "resolve") run(ops.resolve(sel, me, code, note));
  if (a === "approve") run(ops.approve(sel, me));
  if (a === "reject") run(ops.rejectResolution(sel, me, "Refusé depuis la démo"));
});
const who = $("who") as HTMLSelectElement;
who.innerHTML = Object.values(PEOPLE).map((p) => `<option value="${p.id}">${p.id} (${({ SUPPORT: "support", FINANCE: "finance", ADMIN: "admin" } as Record<Role, string>)[p.role]})</option>`).join("");
who.value = me.id;
who.addEventListener("change", () => { me = PEOPLE[who.value]!; render(); });
render();
