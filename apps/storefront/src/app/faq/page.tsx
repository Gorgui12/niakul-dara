import type { Metadata } from "next";
import { ContentPage } from "@/components/ContentPage";

export const metadata: Metadata = {
  title: "Questions fréquentes",
  description: "Réponses aux questions courantes : paiement, livraison, retours, vendeurs et suivi de commande sur ÑAKUL DARA.",
  alternates: { canonical: "/faq" },
};

const QA: Array<[string, string]> = [
  ["Comment payer ma commande ?", "Le paiement se fait en ligne. Le paiement à la livraison n'est pas proposé pour le moment. Votre commande est confirmée uniquement lorsque le prestataire de paiement confirme le règlement."],
  ["Pourquoi ma commande indique « paiement en attente » ?", "Tant que le prestataire n'a pas confirmé le paiement, la commande n'est pas payée. Revenir sur le site ne suffit pas à la confirmer. Si le paiement n'aboutit pas, la commande expire et le stock est libéré."],
  ["Comment suivre mon colis ?", "Dans « Mes commandes », chaque colis affiche son statut et son historique. Une commande avec plusieurs vendeurs donne plusieurs colis."],
  ["Puis-je retourner un produit ?", "Oui, dans les délais indiqués sur la page Retours et remboursements : 72 heures de rétractation et 7 jours pour signaler un produit non conforme ou défectueux."],
  ["Comment vérifier les caractéristiques d'un produit avant d'acheter ?", "Lisez le tableau « Caractéristiques » de la fiche produit : il reprend ce que le vendeur a renseigné. Une information absente n'est pas garantie : posez la question au vendeur ou consultez nos guides d'achat."],
  ["Que se passe-t-il si un vendeur refuse ma commande ?", "Le stock est libéré et votre paiement est remboursé."],
];

export default function Faq() {
  return (
    <ContentPage title="Questions fréquentes" path="/faq">
      <dl className="space-y-6">
        {QA.map(([q, a]) => (
          <div key={q}><dt className="font-semibold text-ink">{q}</dt><dd className="mt-1">{a}</dd></div>
        ))}
      </dl>
    </ContentPage>
  );
}
