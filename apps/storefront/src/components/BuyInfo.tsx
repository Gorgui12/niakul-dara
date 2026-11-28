import Link from "next/link";
import { getConfig } from "@/lib/api";
import { IconReturn, IconShield, IconTruck } from "@/ui";

/** Réponses aux questions qui bloquent l'achat, affichées sur la fiche produit : livraison, paiement, retours. Rien d'inventé : paiement lu sur la config de l'API. */
export async function BuyInfo() {
  const cfg = await getConfig().catch(() => null);
  const pay = !cfg ? "Les moyens de paiement sont affichés à l'étape de commande."
    : cfg.testMode ? "Environnement de test : le paiement est simulé, aucun argent réel n'est débité."
    : cfg.paymentsAvailable ? `Paiement en ligne : ${cfg.paymentMethods.map((m) => m.label).join(", ")}. Le paiement à la livraison n'est pas proposé.`
    : "Le paiement en ligne n'est pas encore ouvert. Le paiement à la livraison n'est pas proposé.";
  const rows = [
    { Icon: IconTruck, t: "Livraison", d: "Un colis par vendeur, avec son suivi dans votre compte. Les frais sont affichés dans le panier.", href: "/livraison", l: "Détails de livraison" },
    { Icon: IconShield, t: "Paiement", d: pay },
    { Icon: IconReturn, t: "Retours", d: "Délai de rétractation et demande de retour encadrés.", href: "/retours-remboursements", l: "Lire les règles" },
  ];
  return (
    <ul className="divide-y divide-line rounded-panel border border-line bg-white">
      {rows.map(({ Icon, t, d, href, l }) => (
        <li key={t} className="flex gap-3 p-4">
          <Icon className="mt-0.5 shrink-0 text-ocean-700" />
          <div className="text-sm"><p className="font-display font-semibold">{t}</p><p className="text-ink-soft">{d}{href && <> <Link href={href} className="font-semibold text-ocean-700">{l}</Link></>}</p></div>
        </li>
      ))}
    </ul>
  );
}
