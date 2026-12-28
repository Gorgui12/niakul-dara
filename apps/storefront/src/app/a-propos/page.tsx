import type { Metadata } from "next";
import Link from "next/link";
import { ContentPage } from "@/components/ContentPage";

export const metadata: Metadata = {
  title: "À propos",
  description: "ÑAKUL DARA est une marketplace généraliste multi-vendeurs lancée dans la région de Dakar : plusieurs catégories, plusieurs vendeurs, suivi de livraison.",
  alternates: { canonical: "/a-propos" },
};

export default function About() {
  return (
    <ContentPage title="À propos de ÑAKUL DARA" path="/a-propos">
      <p>ÑAKUL DARA est une marketplace multi-vendeurs lancée dans la région de Dakar. Des vendeurs indépendants y publient leurs produits ; nous fournissons le paiement en ligne, le suivi de livraison et le service après-vente.</p>
      <h2>Notre approche</h2>
      <p>Nous commençons par la région de Dakar afin de maîtriser la qualité de service avant d'étendre progressivement la plateforme à tout le Sénégal, puis à l'Afrique de l'Ouest, à l'Afrique et au-delà.</p>
      <ul>
        <li>Des caractéristiques adaptées à chaque catégorie de produits, renseignées par les vendeurs.</li>
        <li>Des vendeurs examinés avant d'être autorisés à vendre.</li>
        <li>Un paiement confirmé par le prestataire avant toute expédition, et un suivi de colis.</li>
      </ul>
      <p>Pour bien préparer un achat, consultez nos <Link className="text-ocean-700 underline" href="/guides">guides</Link>. Pour toute question, la page <Link className="text-ocean-700 underline" href="/contact">contact</Link> vous indique comment nous joindre.</p>
    </ContentPage>
  );
}
