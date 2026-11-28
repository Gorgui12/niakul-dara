/**
 * Sérialisation JSON-LD sûre : `<`, `>`, `&` et les séparateurs de ligne Unicode sont échappés, ce qui empêche
 * toute fermeture prématurée de la balise <script> par un contenu non fiable (titre ou description vendeur).
 */
export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(new RegExp("\\u2028", "g"), "\\u2028")
    .replace(new RegExp("\\u2029", "g"), "\\u2029");
}

export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(data) }} />;
}
