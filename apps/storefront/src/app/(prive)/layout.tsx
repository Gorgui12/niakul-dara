import type { Metadata } from "next";
import type { ReactNode } from "react";

// Panier, compte, paiement, commandes : jamais indexés, jamais mis en cache public.
export const metadata: Metadata = { robots: { index: false, follow: false, nocache: true } };

export default function PriveLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
