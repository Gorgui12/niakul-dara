import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, ErrorState, useApi, useLogout, useMe } from "@nakul/ui";
import { PageSkeleton, cx } from "./ui.js";

const GROUPS: Array<{ title: string; items: Array<{ to: string; label: string; end?: boolean }> }> = [
  { title: "Pilotage", items: [{ to: "/", label: "Tableau de bord", end: true }, { to: "/analyses", label: "Analyses" }] },
  { title: "Catalogue", items: [{ to: "/produits", label: "Produits" }, { to: "/produits/import-jumia", label: "Importer depuis Jumia" }, { to: "/stock", label: "Stock" }] },
  { title: "Ventes", items: [{ to: "/commandes", label: "Commandes" }, { to: "/reclamations", label: "Réclamations" }] },
  { title: "Argent", items: [{ to: "/finances", label: "Finances" }] },
  { title: "Compte", items: [{ to: "/profil", label: "Profil boutique" }, { to: "/bientot", label: "À venir" }] },
];
const TABS = [{ to: "/", label: "Accueil", end: true }, { to: "/commandes", label: "Commandes" }, { to: "/produits", label: "Produits" }, { to: "/finances", label: "Finances" }] as Array<{ to: string; label: string; end?: boolean }>;

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" }> = {
  APPROVED: { label: "Boutique active", tone: "success" }, PENDING: { label: "En attente de validation", tone: "warning" }, SUSPENDED: { label: "Suspendue", tone: "danger" }, REJECTED: { label: "Inscription refusée", tone: "danger" },
};

function MoreSheet({ open, onClose, onLogout }: { open: boolean; onClose: () => void; onLogout: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open && typeof d.showModal === "function") d.showModal(); if (!open && d.open && typeof d.close === "function") d.close(); }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-label="Menu complet" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="flex h-full flex-col overflow-y-auto p-4">
        <div className="mb-2 flex items-center justify-between"><p className="font-bold text-brand-700">Menu</p><button className="rounded-lg px-2 py-1 text-sm underline" onClick={onClose}>Fermer</button></div>
        {GROUPS.map((g) => (
          <div key={g.title} className="mt-3"><p className="px-2 text-xs font-semibold uppercase tracking-wide text-ink-mute">{g.title}</p>
            {g.items.map((i) => <NavLink key={i.to} to={i.to} end={i.end ?? false} onClick={onClose} className={({ isActive }) => cx("block rounded-lg px-3 py-3 text-sm font-medium", isActive ? "bg-brand-50 text-brand-700" : "text-ink-soft hover:bg-mist")}>{i.label}</NavLink>)}
          </div>
        ))}
        <button className="mt-6 rounded-lg px-3 py-3 text-left text-sm text-ink-soft hover:bg-mist" onClick={onLogout}>Déconnexion</button>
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
  if (me.data.role !== "SELLER") return <div className="mx-auto max-w-md py-16"><Alert tone="warning">Ce compte n'est pas un compte vendeur.</Alert><button className="mt-4 text-sm underline" onClick={() => logout.mutate()}>Se déconnecter</button></div>;

  const out = () => logout.mutate(undefined, { onSuccess: () => nav("/connexion") });
  const status = store.data?.store.status;
  const note = store.data?.store.reviewNote ?? null;
  const st = status ? STATUS[status] : undefined;
  const link = ({ isActive }: { isActive: boolean }) => cx("block rounded-lg px-3 py-2 text-sm font-medium", isActive ? "bg-brand-50 text-brand-700" : "text-ink-soft hover:bg-mist");
  return (
    <div className="min-h-screen md:flex">
      <a href="#contenu" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2">Aller au contenu</a>
      <aside className="hidden w-60 shrink-0 border-r border-brand-100 bg-white p-4 md:block">
        <p className="text-lg font-extrabold text-brand-700">ÑAKUL DARA</p>
        <p className="text-xs text-ink-mute">Espace vendeur</p>
        {store.data && <div className="mb-4 mt-3 rounded-lg bg-mist p-3"><p className="truncate text-sm font-semibold">{store.data.store.name}</p>{st && <div className="mt-1"><Badge tone={st.tone}>{st.label}</Badge></div>}</div>}
        <nav aria-label="Navigation vendeur" className="space-y-3">
          {GROUPS.map((g) => (
            <div key={g.title}><p className="px-3 text-[11px] font-semibold uppercase tracking-wide text-ink-mute">{g.title}</p>
              {g.items.map((i) => <NavLink key={i.to} to={i.to} end={i.end ?? false} className={link}>{i.label}</NavLink>)}</div>
          ))}
        </nav>
        <button className="mt-6 px-3 text-sm text-ink-mute hover:underline" onClick={out}>Déconnexion</button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-brand-100 bg-white px-4 py-3 md:hidden">
          <div className="min-w-0"><p className="font-extrabold text-brand-700">ÑAKUL DARA</p>{store.data && <p className="truncate text-xs text-ink-mute">{store.data.store.name}</p>}</div>
          {st && <Badge tone={st.tone}>{st.label}</Badge>}
        </header>
        <main id="contenu" tabIndex={-1} className="flex-1 p-4 pb-24 md:p-6 md:pb-6">
          {status === "PENDING" && <div className="mb-6"><Alert tone="warning">Votre boutique est <strong>en attente de validation</strong> par l'équipe ÑAKUL DARA. Vous pourrez publier des produits et recevoir des commandes dès son approbation.{note && <> Message de l'équipe : <strong>{note}</strong></>}</Alert></div>}
          {status === "SUSPENDED" && <div className="mb-6"><Alert tone="danger">Votre boutique est <strong>suspendue</strong>. Contactez le support.{note && <> Motif : <strong>{note}</strong></>}</Alert></div>}
          {status === "REJECTED" && <div className="mb-6"><Alert tone="danger">Votre inscription a été <strong>refusée</strong>. Contactez le support.{note && <> Motif : <strong>{note}</strong></>}</Alert></div>}
          <Outlet context={{ status }} />
        </main>
        <nav aria-label="Navigation rapide" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-brand-100 bg-white md:hidden">
          {TABS.map((t) => <NavLink key={t.to} to={t.to} end={t.end ?? false} className={({ isActive }) => cx("py-3 text-center text-xs font-semibold", isActive ? "text-brand-700" : "text-ink-mute")}>{t.label}</NavLink>)}
          <button className="py-3 text-center text-xs font-semibold text-ink-mute" aria-haspopup="dialog" onClick={() => setMore(true)}>Plus</button>
        </nav>
        <MoreSheet open={more} onClose={() => setMore(false)} onLogout={out} />
      </div>
    </div>
  );
}
