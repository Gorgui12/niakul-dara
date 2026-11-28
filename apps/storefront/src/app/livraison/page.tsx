import type { Metadata } from "next";
import { ContentPage } from "@/components/ContentPage";

export const metadata: Metadata = {
  title: "Livraison",
  description: "Comment fonctionne la livraison sur ÑAKUL DARA : transporteur, suivi du colis, tentatives de remise et modes de paiement.",
  alternates: { canonical: "/livraison" },
};

export default function Livraison() {
  return (
    <ContentPage title="Livraison" path="/livraison">
      <p>Les commandes sont expédiées par les vendeurs puis livrées par un transporteur partenaire. Si votre panier contient des produits de plusieurs vendeurs, vous recevez un colis par vendeur, chacun avec son propre suivi.</p>
      <h2>Transporteur et suivi</h2>
      <p>Nous avons retenu La Poste Sénégal, présente sur l'ensemble du territoire, avec un suivi automatisé du colis. L'intégration technique avec La Poste est en cours : tant qu'elle n'est pas terminée, les délais et tarifs définitifs ne sont pas publiés ici. Nous ne communiquons pas de délai que nous ne pouvons pas tenir.</p>
      <h2>Paiement</h2>
      <p>Le paiement se fait en ligne avant l'expédition. Le paiement à la livraison n'est pas proposé pour le moment. Votre commande n'est confirmée qu'après confirmation du paiement par notre prestataire.</p>
      <h2>Livraison manquée</h2>
      <p>Si la remise échoue, le transporteur effectue une seconde tentative. Après deux tentatives infructueuses, le colis retourne chez le vendeur et vous êtes recontacté pour la suite (nouvelle livraison ou remboursement selon la situation).</p>
      <h2>Suivre ma commande</h2>
      <p>Connectez-vous et ouvrez « Mes commandes » : chaque colis affiche son statut et son historique.</p>
    </ContentPage>
  );
}
