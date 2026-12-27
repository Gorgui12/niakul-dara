"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Alert, Loading } from "@/ui";
import { useMe } from "@nakul/ui";

/** Garde d'accès côté navigateur pour l'UX. La VRAIE protection est côté API (cookie de session + propriété des commandes). */
export default function CompteLayout({ children }: { children: ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (!me.isLoading && !me.isError && !me.data) router.replace(`/connexion?next=${encodeURIComponent(pathname)}`);
  }, [me.isLoading, me.isError, me.data, router, pathname]);
  if (me.isLoading || (!me.data && !me.isError)) return <Loading />;
  if (me.isError) return <Alert tone="danger">Impossible de vérifier votre session.</Alert>;
  if (me.data!.role !== "BUYER") return <Alert tone="warning">Vous êtes connecté avec un compte {me.data!.role === "SELLER" ? "vendeur" : me.data!.role === "DRIVER" ? "livreur" : "administrateur"}. Utilisez un compte acheteur pour commander.</Alert>;
  return <>{children}</>;
}
