import { ISSUE_CATEGORIES, type IssueCategory } from "./categories.js";
import type { HelpArticle } from "./help.js";

/**
 * Aide au tri — RÈGLES LOCALES, PAS D'INTELLIGENCE ARTIFICIELLE.
 *
 * Le produit ne dispose d'aucun service d'IA branché. Nous n'inventons donc aucune capacité :
 * cette couche applique des règles déterministes (mots-clés → catégorie, catégorie → checklist,
 * gravité → modèle de réponse). Chaque suggestion est étiquetée « règle automatique » côté
 * interface, et le port `SupportAssistant` est prêt à recevoir un moteur plus riche plus tard,
 * sans changement d'appelant.
 */

export interface CategorySuggestion {
  readonly categoryId: string;
  readonly label: string;
  readonly confidence: "HIGH" | "MEDIUM" | "LOW";
  /** Nombre de correspondances de mots-clés — explicable à l'utilisateur. */
  readonly matches: number;
  readonly reason: string;
}

export interface TriageSuggestion {
  readonly categories: readonly CategorySuggestion[];
  /** Questions de qualification à poser si aucune catégorie ne se détache. */
  readonly questions: readonly string[];
  readonly engine: "RULES";
}

const normalize = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Compte les correspondances d'une catégorie ; les tours de désambiguïsation évitent qu'un
 *  mot très courant (ex. « commande ») écrase le motif précis (« non reçue »). */
const score = (text: string, cat: IssueCategory): number => {
  let n = 0;
  for (const kw of cat.keywords) if (text.includes(normalize(kw))) n += kw.includes(" ") ? 2 : 1;
  return n;
};

export const suggestCategories = (description: string, limit = 3): TriageSuggestion => {
  const text = normalize(description);
  const scored = ISSUE_CATEGORIES.map((c) => ({ c, s: score(text, c) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const top = scored.slice(0, limit);
  const best = top[0]?.s ?? 0;
  const categories: CategorySuggestion[] = top.map((x) => ({
    categoryId: x.c.id,
    label: x.c.label,
    matches: x.s,
    confidence: x.s >= best && best >= 4 ? "HIGH" : x.s >= 2 ? "MEDIUM" : "LOW",
    reason: `Correspond à ${x.s} mot(s)-clé(s) de « ${x.c.label} » (règle automatique, sans IA).`,
  }));
  const questions = categories.length === 0
    ? [
        "Quand la situation s'est-elle produite ?",
        "Concerne-t-elle une commande identifiée ?",
        "S'agit-il d'un problème de paiement, de livraison ou de produit ?",
      ]
    : [];
  return { categories, questions, engine: "RULES" };
};

export interface CandidateArticle { readonly slug: string; readonly title: string; readonly score: number }

/** Retrouve les articles utiles pour une catégorie (et, en second, par mots-clés). */
export const suggestArticles = (input: { categoryId?: string; text?: string; articles: readonly HelpArticle[] }, limit = 3): CandidateArticle[] => {
  const cat = input.categoryId ? ISSUE_CATEGORIES.find((c) => c.id === input.categoryId) : undefined;
  const text = input.text ? normalize(input.text) : "";
  const out = input.articles
    .map((a) => {
      let s = 0;
      if (cat && a.relatedCategoryIds.includes(cat.id)) s += 5;
      if (cat && a.group === cat.group) s += 2;
      if (text) {
        for (const t of a.tags) if (text.includes(normalize(t))) s += 2;
        if (normalize(a.title).split(/\s+/).some((w) => w.length > 3 && text.includes(w))) s += 1;
      }
      return { slug: a.slug, title: a.title, score: s };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return out;
};

/** Checklist de preuves : reprend les éléments habituellement utiles pour la catégorie. */
export const evidenceChecklist = (categoryId: string): readonly string[] => {
  const c = ISSUE_CATEGORIES.find((x) => x.id === categoryId);
  return c ? c.evidence : [];
};

/**
 * Modèle de réponse destiné au PERSONNEL (jamais envoyé tel quel). Il rappelle la procédure
 * et les éléments attendus ; l'agent adapte et signe. Aucune donnée de dossier n'est inventée.
 */
export const replyTemplate = (categoryId: string): string => {
  const c = ISSUE_CATEGORIES.find((x) => x.id === categoryId);
  const head = c ? `Nous avons bien reçu votre dossier « ${c.label} ».` : "Nous avons bien reçu votre dossier.";
  const body: string[] = [head, "Nous examinons les faits de votre commande et revenons vers vous avec une décision motivée."];
  if (c && c.evidence.length) body.push(`Si vous les avez, ces éléments accélèrent l'analyse : ${c.evidence.join(", ")}.`);
  body.push("Vous suivez l'avancement à tout moment depuis votre espace Support.");
  return body.join("\n\n");
};

/**
 * Port d'extension : si un moteur (LLM ou modèle interne) est branché un jour, il implémente
 * cette interface et le centre de support l'appellera à la place des règles. Tant qu'aucun
 * moteur n'est fourni, `RULES` est utilisé et l'interface l'affiche comme tel.
 */
export interface SupportAssistant {
  readonly kind: "RULES" | "MODEL";
  triage(description: string): TriageSuggestion;
  replyTemplate(categoryId: string): string;
}

export const rulesAssistant: SupportAssistant = {
  kind: "RULES",
  triage: (description) => suggestCategories(description),
  replyTemplate,
};
