"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLogout, useMe } from "@nakul/ui";
import { useFavorites } from "@/favorites";
import { Alert, Button, Card } from "@/ui";

/** Espace client. Seules les fonctions réellement disponibles côté serveur sont proposées ; le reste est annoncé honnêtement. */
export function AccountPage() {
  const me = useMe();
  const fav = useFavorites();
  const logout = useLogout();
  const router = useRouter();
  if (!me.data) return null; // le layout du compte gère l'attente et la redirection
  const tile = "block rounded-panel border border-line bg-white p-5 no-underline hover:border-ocean-400";
  return (
    <div className="space-y-6">
      <h1 className="font-display text-step-2 font-bold">Mon compte</h1>
      <Card>
        <h2 className="font-display text-step-1 font-bold">Profil</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-ink-mute">Nom</dt><dd className="font-semibold">{me.data.name}</dd></div>
          <div><dt className="text-ink-mute">Adresse e-mail</dt><dd className="font-semibold">{me.data.email}</dd></div>
        </dl>
      </Card>
      <ul className="grid gap-4 sm:grid-cols-2">
        <li><Link href="/commandes" className={tile}><p className="font-display text-step-1 font-semibold text-ink">Mes commandes</p><p className="mt-1 text-sm text-ink-soft">Paiement, suivi des colis, signalement d'un problème ou demande de retour.</p></Link></li>
        <li><Link href="/favoris" className={tile}><p className="font-display text-step-1 font-semibold text-ink">Mes favoris ({fav.ids.length})</p><p className="mt-1 text-sm text-ink-soft">Produits enregistrés sur cet appareil.</p></Link></li>
      </ul>
      <Card className="space-y-3">
        <h2 className="font-display text-step-1 font-bold">Adresses et sécurité</h2>
        <Alert tone="info">Le carnet d'adresses n'est pas encore disponible : vous saisissez l'adresse de livraison à chaque commande, avec votre nom et votre téléphone. La modification du mot de passe et du profil n'est pas encore disponible non plus.</Alert>
        <Button variant="secondary" loading={logout.isPending} onClick={() => logout.mutate(undefined, { onSuccess: () => router.push("/") })}>Se déconnecter</Button>
      </Card>
    </div>
  );
}
