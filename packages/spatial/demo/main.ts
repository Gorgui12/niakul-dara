import {
  BUDGET_DISCLAIMER, checkFit, computeBudget, floorAreaMm2, netWallAreaMm2, paintLiters,
  rectangularRoom, unitsNeeded, type BudgetLine, type FitIssue, type Placement, type Room,
} from "../src/index.js";

interface Item { id: string; label: string; l: number; w: number; h: number; priceMinor: number; available: boolean }
// Données d'exemple (dimensions en mm, prix en FCFA) : à remplacer par le catalogue réel.
const CATALOG: Item[] = [
  { id: "canape3", label: "Canapé 3 places", l: 2100, w: 950, h: 850, priceMinor: 285_000, available: true },
  { id: "fauteuil", label: "Fauteuil", l: 850, w: 850, h: 880, priceMinor: 95_000, available: true },
  { id: "tablebasse", label: "Table basse", l: 1100, w: 600, h: 420, priceMinor: 45_000, available: true },
  { id: "biblio", label: "Bibliothèque", l: 800, w: 320, h: 1900, priceMinor: 78_000, available: true },
  { id: "meubletv", label: "Meuble TV", l: 1600, w: 400, h: 500, priceMinor: 62_000, available: true },
  { id: "armoire", label: "Armoire 2 portes", l: 1000, w: 580, h: 2200, priceMinor: 165_000, available: false },
];
const PAINT_PRICE = 9_500, PAINT_YIELD = 10, TILE_PRICE = 4_800, TILE_MM = 600, DELIVERY = 15_000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const svg = document.getElementById("plan") as unknown as SVGSVGElement;
const fmt = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/ /g, " ") + " FCFA";
const m2 = (mm2: number) => (mm2 / 1e6).toFixed(1).replace(".", ",") + " m²";
const cm = (mm: number) => Math.round(mm / 10);

let room: Room = rectangularRoom("salon", 4800, 3600, 2500);
let placed: Placement[] = [];
let selected: string | null = null;
let seq = 0;
const meta = new Map<string, Item>();

const NS = "http://www.w3.org/2000/svg";
const el = (n: string, a: Record<string, string | number>) => {
  const e = document.createElementNS(NS, n);
  for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
  return e;
};
const ext = (p: Placement) => (p.rotation === 0 ? { w: p.footprint.lengthMm, d: p.footprint.widthMm } : { w: p.footprint.widthMm, d: p.footprint.lengthMm });
const ISSUE: Record<FitIssue, string> = {
  OUTSIDE_ROOM: "sort de la pièce", TOO_TALL: "trop haut pour le plafond", COLLISION: "chevauche un autre meuble", WALL_CORNER_INSIDE: "heurte un angle de mur",
};
function issuesFor(p: Placement) {
  return checkFit(room, p, placed.filter((o) => o.id !== p.id)).issues;
}

function draw() {
  const pad = 600;
  const bb = room.polygon.reduce((a, p) => ({ x: Math.max(a.x, p.x), y: Math.max(a.y, p.y) }), { x: 0, y: 0 });
  svg.setAttribute("viewBox", `${-pad} ${-pad} ${bb.x + pad * 2} ${bb.y + pad * 2}`);
  svg.replaceChildren();
  // grille 500 mm
  const g = el("g", { class: "grid" });
  for (let x = 0; x <= bb.x; x += 500) g.append(el("line", { x1: x, y1: 0, x2: x, y2: bb.y }));
  for (let y = 0; y <= bb.y; y += 500) g.append(el("line", { x1: 0, y1: y, x2: bb.x, y2: y }));
  svg.append(el("polygon", { class: "room", points: room.polygon.map((p) => `${p.x},${p.y}`).join(" ") }), g);
  // cotes
  const t = (x: number, y: number, s: string, anchor = "middle") => { const e = el("text", { x, y, class: "dim", "text-anchor": anchor }); e.textContent = s; return e; };
  svg.append(t(bb.x / 2, -220, `${cm(bb.x)} cm`), t(-220, bb.y / 2, `${cm(bb.y)} cm`, "middle"));
  svg.lastElementChild!.setAttribute("transform", `rotate(-90 -220 ${bb.y / 2})`);
  for (const p of placed) {
    const { w, d } = ext(p);
    const bad = issuesFor(p).length > 0;
    const it = meta.get(p.id)!;
    const grp = el("g", { class: `item${bad ? " bad" : ""}${selected === p.id ? " sel" : ""}`, "data-id": p.id });
    grp.append(el("rect", { x: p.x, y: p.y, width: w, height: d, rx: 30 }));
    const lbl = el("text", { x: p.x + w / 2, y: p.y + d / 2 - 20, class: "lbl", "text-anchor": "middle" });
    lbl.textContent = it.label;
    const dm = el("text", { x: p.x + w / 2, y: p.y + d / 2 + 170, class: "dim sm", "text-anchor": "middle" });
    dm.textContent = `${cm(w)} × ${cm(d)}`;
    grp.append(lbl, dm);
    svg.append(grp);
  }
  renderPanel();
}

function renderPanel() {
  const list = $("placed");
  list.replaceChildren();
  if (placed.length === 0) list.innerHTML = `<li class="muted">Aucun meuble. Ajoutez-en depuis le catalogue.</li>`;
  for (const p of placed) {
    const it = meta.get(p.id)!;
    const iss = issuesFor(p);
    const li = document.createElement("li");
    li.className = (selected === p.id ? "sel " : "") + (iss.length ? "bad" : "");
    li.innerHTML = `<button class="pick" data-pick="${p.id}"><b>${it.label}</b><span>${iss.length ? iss.map((i) => ISSUE[i.code]).join(", ") : "tient dans la pièce"}</span></button>
      <button class="mini" data-rot="${p.id}" aria-label="Pivoter ${it.label}">Pivoter</button>
      <button class="mini" data-del="${p.id}" aria-label="Retirer ${it.label}">Retirer</button>`;
    list.append(li);
  }
  // Budget : meubles comptés ; peinture et sol calculés avec pertes (estimations étiquetées).
  const counts = new Map<string, number>();
  for (const p of placed) { const k = meta.get(p.id)!.id; counts.set(k, (counts.get(k) ?? 0) + 1); }
  const lines: BudgetLine[] = [...counts].map(([k, q]) => {
    const it = CATALOG.find((c) => c.id === k)!;
    return { variantId: k, label: it.label, quantity: q, unitPriceMinor: it.priceMinor, priceAsOf: "2026-10-11", provenance: "COUNTED", available: it.available };
  });
  const liters = paintLiters(netWallAreaMm2(room), 2, PAINT_YIELD);
  const tiles = unitsNeeded(floorAreaMm2(room), TILE_MM * TILE_MM, 1000);
  if ($<HTMLInputElement>("withPaint").checked) lines.push({ variantId: "peinture", label: `Peinture murale, ${liters} L (2 couches)`, quantity: liters, unitPriceMinor: PAINT_PRICE, priceAsOf: "2026-10-11", provenance: "CALCULATED", available: true });
  if ($<HTMLInputElement>("withTiles").checked) lines.push({ variantId: "carrelage", label: `Carrelage 60×60, ${tiles} u (10 % de pertes)`, quantity: tiles, unitPriceMinor: TILE_PRICE, priceAsOf: "2026-10-11", provenance: "ESTIMATED", available: true });
  const b = computeBudget(lines, placed.length ? { amountMinor: DELIVERY, status: "ESTIMATED" } : null);
  const rows = (ls: readonly BudgetLine[]) => ls.map((l) => `<tr><td>${l.label}</td><td class="n">${l.quantity}</td><td class="n">${fmt(l.quantity * l.unitPriceMinor)}</td></tr>`).join("") || `<tr><td colspan="3" class="muted">—</td></tr>`;
  $("budget").innerHTML = `
    <h3>Produits choisis <small>quantités comptées</small></h3><table>${rows(b.selected.lines)}<tr class="tot"><td colspan="2">Sous-total</td><td class="n">${fmt(b.selected.totalMinor)}</td></tr></table>
    <h3>Matériaux estimés <small>calculés avec pertes</small></h3><table>${rows(b.estimatedMaterials.lines)}<tr class="tot"><td colspan="2">Sous-total</td><td class="n">${fmt(b.estimatedMaterials.totalMinor)}</td></tr></table>
    ${b.delivery ? `<p class="deliv">Livraison estimée : ${fmt(b.delivery.amountMinor)}</p>` : ""}
    <ul class="unk">${b.unknowns.map((u) => `<li>${u}</li>`).join("")}</ul>
    <p class="disc">${BUDGET_DISCLAIMER}</p>`;
  $("area").textContent = `${m2(floorAreaMm2(room))} au sol · murs ${m2(netWallAreaMm2(room))}`;
}

function add(it: Item) {
  const id = `${it.id}#${++seq}`;
  meta.set(id, it);
  const p: Placement = { id, footprint: { lengthMm: it.l, widthMm: it.w, heightMm: it.h }, x: 300 + (seq % 4) * 150, y: 300 + (seq % 3) * 150, rotation: 0 };
  placed.push(p);
  selected = id;
  draw();
}

const catalogEl = $("catalog");
for (const it of CATALOG) {
  const b = document.createElement("button");
  b.className = "cat";
  b.disabled = !it.available;
  b.innerHTML = `<b>${it.label}</b><span class="mono">${cm(it.l)} × ${cm(it.w)} × ${cm(it.h)} cm</span><span>${it.available ? fmt(it.priceMinor) : "Indisponible"}</span>`;
  b.addEventListener("click", () => add(it));
  catalogEl.append(b);
}

$("panel").addEventListener("click", (e) => {
  const t = (e.target as HTMLElement).closest("button");
  if (!t) return;
  const d = t.dataset;
  if (d.pick) { selected = d.pick; draw(); }
  if (d.del) { placed = placed.filter((p) => p.id !== d.del); if (selected === d.del) selected = null; draw(); }
  if (d.rot) { const p = placed.find((q) => q.id === d.rot); if (p) { p.rotation = p.rotation === 0 ? 90 : 0; draw(); } }
});
$("withPaint").addEventListener("change", renderPanel);
$("withTiles").addEventListener("change", renderPanel);

function applyRoom() {
  const w = Number($<HTMLInputElement>("rw").value), d = Number($<HTMLInputElement>("rd").value), h = Number($<HTMLInputElement>("rh").value);
  const err = $("roomErr");
  try {
    if (![w, d, h].every((v) => Number.isFinite(v) && v >= 100)) throw new Error("Saisissez des dimensions en cm, d'au moins 100.");
    room = rectangularRoom("salon", Math.round(w * 10), Math.round(d * 10), Math.round(h * 10));
    err.textContent = "";
    draw();
  } catch (e) { err.textContent = (e as Error).message; }
}
for (const id of ["rw", "rd", "rh"]) $(id).addEventListener("input", applyRoom);

// Glisser-déposer : pointeur → coordonnées pièce (mm), accrochage 50 mm.
let drag: { id: string; dx: number; dy: number } | null = null;
const toMm = (e: PointerEvent) => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svg.getScreenCTM()!.inverse()); };
svg.addEventListener("pointerdown", (e) => {
  const g = (e.target as Element).closest("g.item");
  if (!g) { selected = null; draw(); return; }
  const id = g.getAttribute("data-id")!;
  const p = placed.find((q) => q.id === id)!;
  const m = toMm(e);
  drag = { id, dx: m.x - p.x, dy: m.y - p.y };
  selected = id;
  svg.setPointerCapture(e.pointerId);
  draw();
});
svg.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const p = placed.find((q) => q.id === drag!.id)!;
  const m = toMm(e);
  p.x = Math.round((m.x - drag.dx) / 50) * 50;
  p.y = Math.round((m.y - drag.dy) / 50) * 50;
  draw();
});
svg.addEventListener("pointerup", () => { drag = null; });
window.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() === "r" && selected && !(e.target as HTMLElement).matches("input")) {
    const p = placed.find((q) => q.id === selected); if (p) { p.rotation = p.rotation === 0 ? 90 : 0; draw(); }
  }
});

// État initial réaliste : salon avec un canapé bien placé, une table basse et une bibliothèque qui déborde.
add(CATALOG[0]!); placed[0]!.x = 300; placed[0]!.y = 2400;
add(CATALOG[2]!); placed[1]!.x = 800; placed[1]!.y = 1500;
add(CATALOG[3]!); placed[2]!.x = 4300; placed[2]!.y = 200;
selected = null;
draw();
