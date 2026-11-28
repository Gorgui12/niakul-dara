import "server-only";
import type { CatalogFeed, Category, CategoryDetail, Product, ProductList, PublicStore } from "@nakul/api-client";

/** URL INTERNE de l'API (serveur → serveur). Jamais envoyée au navigateur. */
const API_URL = process.env["API_URL"] ?? "http://localhost:3000";

/**
 * Fraîcheur du catalogue : les pages sont servies depuis le cache de données Next pendant `REVALIDATE_S` secondes, et
 * invalidées immédiatement par le webhook /api/revalidate dès qu'un produit, une boutique ou un stock change.
 * Le prix et la disponibilité affichés pour l'achat sont de toute façon relus en direct par le navigateur.
 */
export const REVALIDATE_S = 60;

export class UpstreamError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "UpstreamError";
  }
}

async function get<T>(path: string): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { next: { revalidate: REVALIDATE_S, tags: ["catalog"] } });
  } catch {
    throw new UpstreamError(0, "API injoignable");
  }
  if (res.status === 404) return null; // absent, supprimé ou non publié : la page répondra 404
  if (!res.ok) throw new UpstreamError(res.status, `API ${res.status}`);
  return (await res.json()) as T;
}

const q = (o: Record<string, string | number | boolean | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "" && v !== false) p.set(k, v === true ? "1" : String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const getProducts = (o: { search?: string; category?: string; sort?: string; limit?: number; offset?: number; minPrice?: number; maxPrice?: number; store?: string; inStock?: boolean; brand?: string; attrs?: Record<string, string> } = {}) => {
  const { attrs, ...rest } = o;
  return get<ProductList>(`/api/v1/products${q({ ...rest, ...Object.fromEntries(Object.entries(attrs ?? {}).map(([k, v]) => [`attr.${k}`, v])) })}`);
};
export const getProduct = (idOrSlug: string) => get<Product>(`/api/v1/products/${encodeURIComponent(idOrSlug)}`);
export const getCategories = () => get<Category[]>("/api/v1/categories");
export const getCategory = (slug: string) => get<CategoryDetail>(`/api/v1/categories/${encodeURIComponent(slug)}`);
export const getStore = (slug: string) => get<PublicStore>(`/api/v1/stores/${encodeURIComponent(slug)}`);
export const getFeed = () => get<CatalogFeed>("/api/v1/catalog/feed");

export const getConfig = () => get<import("@nakul/api-client").Config>("/api/v1/config");

/** Centre d'aide public : les seuls articles qu'un visiteur peut lire (les articles dépubliés répondent 404). */
export const getHelpHome = () => get<import("@nakul/api-client").HelpHome>("/api/v1/help");
export const getHelpArticles = (group?: string) => get<Array<import("@nakul/api-client").HelpArticle>>(`/api/v1/help/articles${q({ group })}`);
export const getHelpArticle = (slug: string) => get<import("@nakul/api-client").HelpArticle>(`/api/v1/help/articles/${encodeURIComponent(slug)}`);
