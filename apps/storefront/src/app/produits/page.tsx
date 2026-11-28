import { permanentRedirect } from "next/navigation";

type Props = { searchParams: { search?: string; category?: string } };

/** Anciennes URL de la version SPA (/produits?search=…, /produits?category=…) : redirection permanente 308, sans dupliquer les paramètres. */
export default function LegacyProducts({ searchParams }: Props) {
  const q = typeof searchParams.search === "string" ? searchParams.search.trim() : "";
  const c = typeof searchParams.category === "string" ? searchParams.category.trim() : "";
  if (q) permanentRedirect(`/recherche?q=${encodeURIComponent(q)}`);
  if (c) permanentRedirect(`/categories/${encodeURIComponent(c)}`);
  permanentRedirect("/categories");
}
