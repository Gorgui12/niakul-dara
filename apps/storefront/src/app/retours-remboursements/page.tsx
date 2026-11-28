import type { Metadata } from "next";
import { ContentPage } from "@/components/ContentPage";

export const metadata: Metadata = {
  title: "Retours et remboursements",
  description: "Délais et étapes pour demander un retour ou un remboursement sur ÑAKUL DARA.",
  alternates: { canonical: "/retours-remboursements" },
};

export default function Retours() {
  return (
    <ContentPage title="Retours et remboursements" path="/retours-remboursements" notice="Ces règles sont les règles de lancement de la plateforme. Elles peuvent évoluer après validation juridique des conditions générales de vente.">
      <h2>Délais</h2>
      <ul>
        <li>Délai de rétractation après livraison : 72 heures.</li>
        <li>Demande de retour pour un produit non conforme ou défectueux : dans les 7 jours suivant la livraison.</li>
      </ul>
      <h2>Comment demander un retour</h2>
      <p>Depuis « Mes commandes », ouvrez la commande concernée et utilisez « Signaler un problème » en décrivant la situation. Notre équipe étudie la demande.</p>
      <h2>Remboursement</h2>
      <p>Un remboursement n'est déclenché qu'après validation de la demande. Si un vendeur refuse votre commande avant expédition, vous êtes remboursé. Certains articles peuvent être exclus du retour : la fiche produit le précise lorsque c'est le cas.</p>
    </ContentPage>
  );
}
