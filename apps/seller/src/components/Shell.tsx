import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, useApi, useLogout, useMe } from "@nakul/ui";
import type { LucideIcon } from "lucide-react";
import { PageSkeleton, cx, ErrorState } from "./ui.js";
import { Deco, ICONS } from "./icons.js";

const GROUPS: Array<{ title: string; icon: LucideIcon; items: Array<{ to: string; label: string; icon: LucideIcon; end?: boolean }> }> = [
  { title: "Pilotage", icon: ICONS.Gauge, items: [{ to: "/", label: "Tableau de bord", icon: ICONS.LayoutDashboard, end: true }, { to: "/analyses", label: "Analyses", icon: ICONS.BarChart3 }] },
  { title: "Catalogue", icon: ICONS.FolderTree, items: [{ to: "/produits", label: "Produits", icon: ICONS.Package }, { to: "/produits/import-jumia", label: "Importer depuis Jumia", icon: ICONS.FileSpreadsheet }, { to: "/stock", label: "Stock", icon: ICONS.Boxes }] },
  { title: "Ventes", icon: ICONS.ShoppingBag, items: [{ to: "/commandes", label: "Commandes", icon: ICONS.ShoppingBag }, { to: "/reclamations", label: "Réclamations", icon: ICONS.Flag }] },
  { title: "Argent", icon: ICONS.Wallet, items: [{ to: "/finances", label: "Finances", icon: ICONS.Wallet }] },
  { title: "Compte", icon: ICONS.UserCog, items: [{ to: "/profil", label: "Profil boutique", icon: ICONS.Store }, { to: "/bientot", label: "À venir", icon: ICONS.Sparkles }] },
];
const TABS = [
  { to: "/", label: "Accueil", icon: ICONS.LayoutDashboard, end: true },
  { to: "/commandes", label: "Commandes", icon: ICONS.ShoppingBag },
  { to: "/produits", label: "Produits", icon: ICONS.Package },
  { to: "/finances", label: "Finances", icon: ICONS.Wallet },
] as Array<{ to: string; label: string; icon: LucideIcon; end?: boolean }>;

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" }> = {
  APPROVED: { label: "Boutique active", tone: "success" }, PENDING: { label: "En attente de validation", tone: "warning" }, SUSPENDED: { label: "Suspendue", tone: "danger" }, REJECTED: { label: "Inscription refusée", tone: "danger" },
};

function MoreSheet({ open, onClose, onLogout }: { open: boolean; onClose: () => void; onLogout: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open && typeof d.showModal === "function") d.showModal(); if (!open && d.open && typeof d.close === "function") d.close(); }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-label="Menu complet" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="flex h-full flex-col overflow-y-auto p-4">
        <div className="mb-2 flex items-center justify-between"><div className="flex items-center gap-2"><Deco icon={ICONS.Menu} size={16} className="text-brand-700" /><p className="font-bold text-brand-700">Menu</p></div><button className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm underline" onClick={onClose}><Deco icon={ICONS.X} size={14} />Fermer</button></div>
        {GROUPS.map((g) => (
          <div key={g.title} className="mt-3"><p className="flex items-center gap-1.5 px-2 text-xs font-semibold uppercase tracking-wide text-ink-mute"><Deco icon={g.icon} size={13} />{g.title}</p>
            {g.items.map((i) => <NavLink key={i.to} to={i.to} end={i.end ?? false} onClick={onClose} className={({ isActive }) => cx("flex items-center gap-2.5 rounded-lg px-3 py-3 text-sm font-medium", isActive ? "bg-brand-50 text-brand-700" : "text-ink-soft hover:bg-mist")}><Deco icon={i.icon} size={17} />{i.label}</NavLink>)}
          </div>
        ))}
        <button className="mt-6 flex w-full items-center gap-2.5 rounded-lg px-3 py-3 text-left text-sm text-ink-soft hover:bg-mist" onClick={onLogout}><Deco icon={ICONS.LogOut} size={16} />Déconnexion</button>
      </div>
    </dialog>
  );
}

export function Shell(): ReactNode {
  const me = useMe();
  const api = useApi();
  const logout = useLogout();
  const nav = useNavigate();
  const loc = useLocation();
  const [more, setMore] = useState(false);
  const store = useQuery({ queryKey: ["seller", "me"], queryFn: () => api.seller.me(), enabled: me.data?.role === "SELLER", retry: false });
  useEffect(() => { setMore(false); }, [loc.pathname]);

  if (me.isLoading) return <div className="p-6"><PageSkeleton /></div>;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) return <Navigate to="/connexion" replace />;
  if (me.data.role !== "SELLER") return <div className="mx-auto max-w-md py-16"><Alert tone="warning">Ce compte n'est pas un compte vendeur.</Alert><button className="mt-4 inline-flex items-center gap-1.5 text-sm underline" onClick={() => logout.mutate()}><Deco icon={ICONS.LogOut} size={16} />Se déconnecter</button></div>;

  const out = () => logout.mutate(undefined, { onSuccess: () => nav("/connexion") });
  const status = store.data?.store.status;
  const note = store.data?.store.reviewNote ?? null;
  const st = status ? STATUS[status] : undefined;
  const link = ({ isActive }: { isActive: boolean }) => cx("flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium", isActive ? "bg-brand-50 text-brand-700" : "text-ink-soft hover:bg-mist");
  return (
    <div className="min-h-screen md:flex">
      <a href="#contenu" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2">Aller au contenu</a>
      <aside className="hidden w-60 shrink-0 border-r border-brand-100 bg-white p-4 md:block">
        <p className="flex items-center gap-2 text-lg font-extrabold text-brand-700"><Deco icon={ICONS.Store} size={20} />ÑAKUL DARA</p>
        <p className="text-xs text-ink-mute">Espace vendeur</p>
        {store.data && <div className="mb-4 mt-3 rounded-lg bg-mist p-3"><p className="truncate text-sm font-semibold">{store.data.store.name}</p>{st && <div className="mt-1"><Badge tone={st.tone}>{st.label}</Badge></div>}</div>}
        <nav aria-label="Navigation vendeur" className="space-y-3">
          {GROUPS.map((g) => (
            <div key={g.title}><p className="flex items-center gap-1.5 px-3 text-[11px] font-semibold uppercase tracking-wide text-ink-mute"><Deco icon={g.icon} size={13} />{g.title}</p>
              {g.items.map((i) => <NavLink key={i.to} to={i.to} end={i.end ?? false} className={link}><Deco icon={i.icon} size={17} />{i.label}</NavLink>)}</div>
          ))}
        </nav>
        <button className="mt-6 inline-flex items-center gap-2 px-3 text-sm text-ink-mute hover:underline" onClick={out}><Deco icon={ICONS.LogOut} size={16} />Déconnexion</button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-brand-100 bg-white px-4 py-3 md:hidden">
          <div className="min-w-0"><p className="flex items-center gap-1.5 font-extrabold text-brand-700"><Deco icon={ICONS.Store} size={18} />ÑAKUL DARA</p>{store.data && <p className="truncate text-xs text-ink-mute">{store.data.store.name}</p>}</div>
          {st && <Badge tone={st.tone}>{st.label}</Badge>}
        </header>
        <main id="contenu" tabIndex={-1} className="flex-1 p-4 pb-24 md:p-6 md:pb-6">
          {status === "PENDING" && <div className="mb-6"><Alert tone="warning">Votre boutique est <strong>en attente de validation</strong> par l'équipe ÑAKUL DARA. Vous pourrez publier des produits et recevoir des commandes dès son approbation.{note && <> Message de l'équipe : <strong>{note}</strong></>}</Alert></div>}
          {status === "SUSPENDED" && <div className="mb-6"><Alert tone="danger">Votre boutique est <strong>suspendue</strong>. Contactez le support.{note && <> Motif : <strong>{note}</strong></>}</Alert></div>}
          {status === "REJECTED" && <div className="mb-6"><Alert tone="danger">Votre inscription a été <strong>refusée</strong>. Contactez le support.{note && <> Motif : <strong>{note}</strong></>}</Alert></div>}
          <Outlet context={{ status }} />
        </main>
        <nav aria-label="Navigation rapide" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-brand-100 bg-white md:hidden">
          {TABS.map((t) => <NavLink key={t.to} to={t.to} end={t.end ?? false} className={({ isActive }) => cx("flex flex-col items-center justify-center gap-0.5 py-2 text-center text-xs font-semibold", isActive ? "text-brand-700" : "text-ink-mute")}><Deco icon={t.icon} size={20} /><span>{t.label}</span></NavLink>)}
          <button className="flex flex-col items-center justify-center gap-0.5 py-2 text-center text-xs font-semibold text-ink-mute" aria-haspopup="dialog" onClick={() => setMore(true)}><Deco icon={ICONS.Menu} size={20} /><span>Plus</span></button>
        </nav>
        <MoreSheet open={more} onClose={() => setMore(false)} onLogout={out} />
      </div>
    </div>
  );
}
