import { Fragment, type ReactNode } from "react";

/** Rend le corps d'un article d'aide (texte en clair : paragraphes séparés par une ligne vide, `## ` pour un sous-titre, `**gras**`). */
const inline = (text: string, key: string): ReactNode[] =>
  text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**")
      ? <strong key={`${key}-${i}`} className="font-semibold text-ink">{part.slice(2, -2)}</strong>
      : <Fragment key={`${key}-${i}`}>{part}</Fragment>,
  );

export function HelpBody({ body }: { body: string }) {
  const blocks = body.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <>
      {blocks.map((b, i) =>
        b.startsWith("## ")
          ? <h2 key={i}>{inline(b.slice(3), `h${i}`)}</h2>
          : <p key={i}>{inline(b, `p${i}`)}</p>,
      )}
    </>
  );
}
