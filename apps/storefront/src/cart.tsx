"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/**
 * Le panier local ne stocke que des identifiants et des quantités (plus, en option, le prix vu à l'ajout pour AVERTIR d'un changement de prix). Prix, disponibilité et totaux sont
 * recalculés par le serveur (POST /cart/quote) : rien de ce qui est stocké ici n'est digne de confiance.
 */
export interface CartItem { productId: string; quantity: number; /** Prix vu à l'ajout, SEULEMENT pour avertir d'un changement de prix : jamais utilisé pour un montant. */ seenMinor?: number }
interface CartApi {
  items: CartItem[];
  count: number;
  add: (productId: string, quantity?: number, seenMinor?: number) => void;
  acknowledgePrice: (productId: string, seenMinor: number) => void;
  setQuantity: (productId: string, quantity: number) => void;
  remove: (productId: string) => void;
  clear: () => void;
}

const KEY = "nakul.cart.v1";
const MAX = 20;
const Ctx = createContext<CartApi | null>(null);

function load(): CartItem[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((i): i is CartItem => typeof i?.productId === "string" && Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= MAX)
      .map((i) => ({ productId: i.productId, quantity: i.quantity, ...(Number.isInteger(i.seenMinor) && i.seenMinor! >= 0 ? { seenMinor: i.seenMinor! } : {}) }));
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  // Départ à vide (identique au rendu serveur, pas de désaccord d'hydratation), puis lecture du stockage local.
  const [items, setItems] = useState<CartItem[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => { setItems(load()); setReady(true); }, []);
  useEffect(() => {
    if (!ready) return;
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* stockage indisponible : le panier reste en mémoire */ }
  }, [items, ready]);

  const add = useCallback((productId: string, quantity = 1, seenMinor?: number) => setItems((cur) => {
    const found = cur.find((i) => i.productId === productId);
    if (found) return cur.map((i) => (i.productId === productId ? { ...i, quantity: Math.min(MAX, i.quantity + quantity) } : i));
    return [...cur, { productId, quantity: Math.min(MAX, quantity), ...(seenMinor !== undefined ? { seenMinor } : {}) }];
  }), []);
  const acknowledgePrice = useCallback((productId: string, seenMinor: number) => setItems((cur) => cur.map((i) => (i.productId === productId ? { ...i, seenMinor } : i))), []);
  const setQuantity = useCallback((productId: string, quantity: number) => setItems((cur) =>
    quantity <= 0 ? cur.filter((i) => i.productId !== productId) : cur.map((i) => (i.productId === productId ? { ...i, quantity: Math.min(MAX, Math.floor(quantity)) } : i))), []);
  const remove = useCallback((productId: string) => setItems((cur) => cur.filter((i) => i.productId !== productId)), []);
  const clear = useCallback(() => setItems([]), []);

  const value = useMemo<CartApi>(() => ({ items, count: items.reduce((s, i) => s + i.quantity, 0), add, acknowledgePrice, setQuantity, remove, clear }), [items, add, acknowledgePrice, setQuantity, remove, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCart(): CartApi {
  const c = useContext(Ctx);
  if (!c) throw new Error("CartProvider manquant");
  return c;
}
