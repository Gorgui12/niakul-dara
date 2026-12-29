import { Suspense, lazy } from "react";
import { NavLink, Navigate, Outlet, Route, Routes, useNavigate } from "react-router-dom";
import { Alert, Badge, Card, LoginForm, Loading, useLogout, useMe } from "@nakul/ui";
import type { LucideIcon } from "lucide-react";
import { ErrorState } from "./components/ui.js";
import { Deco, ICONS } from "./components/icons.js";
import { STAFF_LABEL } from "./lib/labels.js";
import { Dashboard } from "./pages/Dashboard.js";
import { Stores } from "./pages/Stores.js";
import { Moderation } from "./pages/Moderation.js";
import { Orders } from "./pages/Orders.js";
import { Cases } from "./pages/Cases.js";

// Modules moins fréquents : chargés à la demande.
const StoreDetail = lazy(() => import("./pages/StoreDetail.js").then((m) => ({ default: m.StoreDetail })));
const Catalog = lazy(() => import("./pages/Catalog.js").then((m) => ({ default: m.Catalog })));
const ProductDetail = lazy(() => import("./pages/ProductDetail.js").then((m) => ({ default: m.ProductDetail })));
const OrderDetail = lazy(() => import("./pages/OrderDetail.js").then((m) => ({ default: m.OrderDetail })));
const Finance = lazy(() => import("./pages/Finance.js").then((m) => ({ default: m.Finance })));
const Settlements = lazy(() => import("./pages/Settlements.js").then((m) => ({ default: m.Settlements })));
const Reconciliation = lazy(() => import("./pages/Reconciliation.js").then((m) => ({ default: m.Reconciliation })));
const Payments = lazy(() => import("./pages/Payments.js").then((m) => ({ default: m.Payments })));
const Claims = lazy(() => import("./pages/Claims.js").then((m) => ({ default: m.Claims })));
const Logistics = lazy(() => import("./pages/Logistics.js").then((m) => ({ default: m.Logistics })));
const Dispatch = lazy(() => import("./pages/Dispatch.js").then((m) => ({ default: m.Dispatch })));
const Audit = lazy(() => import("./pages/Audit.js").then((m) => ({ default: m.Audit })));
const Access = lazy(() => import("./pages/Access.js").then((m) => ({ default: m.Access })));
const Categories = lazy(() => import("./pages/Categories.js").then((m) => ({ default: m.Categories })));
const Support = lazy(() => import("./pages/Support.js").then((m) => ({ default: m.Support })));
const SupportTicket = lazy(() => import("./pages/SupportTicket.js").then((m) => ({ default: m.SupportTicket })));
const SupportArticles = lazy(() => import("./pages/SupportArticles.js").then((m) => ({ default: m.SupportArticles })));
const Soon = lazy(() => import("./pages/Soon.js").then((m) => ({ default: m.Soon })));

function Login() {
  const me = useMe();
  const nav = useNavigate();
  if (me.data?.role === "ADMIN") return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-1 flex items-center gap-2.5 text-2xl font-bold text-brand-700"><Deco icon={ICONS.ShieldCheck} size={26} />ÑAKUL DARA</h1>
      <p className="mb-6 text-slate-600">Administration</p>
      <Card><LoginForm allowedRoles={["ADMIN"]} onSuccess={() => nav("/")} /></Card>
    </div>
  );
}

/** Entrées de navigation : affichées selon les permissions que le SERVEUR a calculées pour ce compte. */
const NAV: Array<{ to: string; label: string; perm: string | null; icon: LucideIcon; end?: boolean }> = [
  { to: "/", label: "Tableau de bord", perm: "dashboard.view", icon: ICONS.LayoutDashboard, end: true },
  { to: "/boutiques", label: "Boutiques", perm: "sellers.view", icon: ICONS.Store },
  { to: "/catalogue", label: "Catalogue", perm: "catalog.view", icon: ICONS.LayoutGrid },
  { to: "/moderation", label: "Modération", perm: "catalog.view", icon: ICONS.Stamp },
  { to: "/rayons", label: "Catégories", perm: "catalog.view", icon: ICONS.Tags },
  { to: "/commandes", label: "Commandes", perm: "orders.view", icon: ICONS.ShoppingBag },
  { to: "/logistique", label: "Logistique", perm: "logistics.view", icon: ICONS.Truck },
  { to: "/repartition", label: "Centre logistique", perm: "logistics.view", icon: ICONS.Route },
  { to: "/finances", label: "Finances", perm: "finance.view", icon: ICONS.Wallet },
  { to: "/litiges", label: "Litiges", perm: "claims.view", icon: ICONS.Scale },
  { to: "/support", label: "Support", perm: "claims.view", icon: ICONS.LifeBuoy },
  { to: "/cas", label: "Cas à traiter", perm: "cases.handle", icon: ICONS.ListTodo },
  { to: "/audit", label: "Journal d'audit", perm: "audit.view", icon: ICONS.ScrollText },
  { to: "/acces", label: "Accès du personnel", perm: "access.view", icon: ICONS.UserCog },
  { to: "/bientot", label: "À venir", perm: null, icon: ICONS.Sparkles },
];

function Shell() {
  const me = useMe();
  const logout = useLogout();
  const nav = useNavigate();
  if (me.isLoading) return <Loading />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) return <Navigate to="/connexion" replace />;
  if (me.data.role !== "ADMIN") return <div className="mx-auto max-w-md py-16"><Alert tone="danger">Accès réservé aux administrateurs.</Alert></div>;
  const perms = new Set(me.data.permissions ?? []);
  const link = ({ isActive }: { isActive: boolean }) => `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-50"}`;
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-slate-200 p-4 md:w-60 md:shrink-0 md:border-b-0 md:border-r">
        <p className="flex items-center gap-2 text-lg font-extrabold text-brand-700"><Deco icon={ICONS.ShieldCheck} size={20} />ÑAKUL DARA</p>
        <p className="text-xs text-slate-600">Administration · {me.data.name}</p>
        <p className="mb-4 mt-1">{me.data.staffRole ? <Badge>{STAFF_LABEL[me.data.staffRole]}</Badge> : <Badge tone="danger">Aucun rôle attribué</Badge>}</p>
        <nav aria-label="Navigation administration">
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {NAV.filter((n) => n.perm === null || perms.has(n.perm)).map((n) => <li key={n.to}><NavLink to={n.to} end={n.end === true} className={link}><Deco icon={n.icon} size={17} />{n.label}</NavLink></li>)}
          </ul>
        </nav>
        <button className="mt-4 inline-flex items-center gap-2 text-sm text-slate-600 hover:underline" onClick={() => logout.mutate(undefined, { onSuccess: () => nav("/connexion") })}><Deco icon={ICONS.LogOut} size={16} />Déconnexion</button>
      </aside>
      <main id="contenu" className="min-w-0 flex-1 p-4 md:p-6">
        {perms.size === 0 && <div className="mb-4"><Alert tone="warning">Votre compte n'a aucune permission. Demandez à un super administrateur de vous attribuer un rôle.</Alert></div>}
        <Suspense fallback={<Loading />}><Outlet /></Suspense>
      </main>
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="connexion" element={<Login />} />
      <Route element={<Shell />}>
        <Route index element={<Dashboard />} />
        <Route path="rayons" element={<Categories />} />
        <Route path="boutiques" element={<Stores />} />
        <Route path="boutiques/:id" element={<StoreDetail />} />
        <Route path="catalogue" element={<Catalog />} />
        <Route path="catalogue/:id" element={<ProductDetail />} />
        <Route path="moderation" element={<Moderation />} />
        <Route path="commandes" element={<Orders />} />
        <Route path="commandes/:id" element={<OrderDetail />} />
        <Route path="logistique" element={<Logistics />} />
        <Route path="repartition" element={<Dispatch />} />
        <Route path="finances" element={<Finance />} />
        <Route path="finances/paiements" element={<Payments />} />
        <Route path="finances/versements" element={<Settlements />} />
        <Route path="finances/rapprochement" element={<Reconciliation />} />
        <Route path="litiges" element={<Claims />} />
        <Route path="support" element={<Support />} />
        <Route path="support/articles" element={<SupportArticles />} />
        <Route path="support/:id" element={<SupportTicket />} />
        <Route path="cas" element={<Cases />} />
        <Route path="audit" element={<Audit />} />
        <Route path="acces" element={<Access />} />
        <Route path="bientot" element={<Soon />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
