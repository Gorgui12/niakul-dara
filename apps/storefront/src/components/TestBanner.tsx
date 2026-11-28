"use client";

import { useQuery } from "@tanstack/react-query";
import { useApi } from "@nakul/ui";

export function TestBanner() {
  const api = useApi();
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => api.config(), staleTime: 60_000 });
  if (!cfg.data?.testMode) return null;
  return <div role="note" className="bg-millet px-4 py-2 text-center text-xs font-semibold text-ink">Environnement de TEST : produits fictifs, paiement simulé. Aucun argent réel n'est débité.</div>;
}
