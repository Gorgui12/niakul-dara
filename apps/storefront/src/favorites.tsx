"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/**
 * Favoris : enregistrés SUR CET APPAREIL uniquement (identifiants de produits, rien d'autre). Ils ne suivent pas le compte
 * d'un appareil à l'autre : l'interface le dit. Le prix et la disponibilité sont relus sur le serveur à l'affichage.
 */
const KEY = "nakul.favorites.v1";
const MAX = 100;
interface Api { ids: string[]; has: (id: string) => boolean; toggle: (id: string) => boolean; remove: (id: string) => void }
const Ctx = createContext<Api | null>(null);

function load(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string").slice(0, MAX) : [];
  } catch { return []; }
}

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => { setIds(load()); setReady(true); }, []);
  useEffect(() => {
    if (!ready) return;
    try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* stockage indisponible */ }
  }, [ids, ready]);
  const has = useCallback((id: string) => ids.includes(id), [ids]);
  const toggle = useCallback((id: string) => {
    const adding = !ids.includes(id);
    setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur].slice(0, MAX)));
    return adding;
  }, [ids]);
  const remove = useCallback((id: string) => setIds((cur) => cur.filter((x) => x !== id)), []);
  const value = useMemo(() => ({ ids, has, toggle, remove }), [ids, has, toggle, remove]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFavorites(): Api {
  const c = useContext(Ctx);
  if (!c) throw new Error("FavoritesProvider manquant");
  return c;
}
