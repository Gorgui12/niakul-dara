import type { Metadata } from "next";
import { ContentPage } from "@/components/ContentPage";

// Texte juridique NON validé : volontairement hors index et hors sitemap tant qu'un juriste ne l'a pas relu.
export const metadata: Metadata = {
  title: "Politique de confidentialité",
  description: "Données personnelles collectées et leurs usages.",
  alternates: { canonical: "/confidentialite" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return (
    <ContentPage title="Politique de confidentialité" path="/confidentialite" notice="Version provisoire : ce texte doit être rédigé ou validé par un juriste avant l'ouverture au public.">
      <p>[À COMPLÉTER AVANT LA MISE EN PRODUCTION : raison sociale, forme juridique, adresse du siège, numéros NINEA et RCCM, responsable de la publication, hébergeur, et le contenu juridique de cette page.]</p>
      <p>Les points à traiter figurent dans <code>docs/NOTE-AVOCAT.md</code>.</p>
    </ContentPage>
  );
}
