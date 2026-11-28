import { ButtonLink } from "@/ui";

export const metadata = { title: "Page introuvable", robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <div className="py-16 text-center">
      <p className="font-display text-step-3 font-extrabold text-ocean-900">Page introuvable</p>
      <p className="mt-2 text-ink-soft">Ce contenu n'existe pas ou n'est plus disponible.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <ButtonLink href="/">Accueil</ButtonLink>
        <ButtonLink href="/categories" variant="secondary">Voir les catégories</ButtonLink>
      </div>
    </div>
  );
}
