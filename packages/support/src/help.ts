import { fail, ok, type SupportResult, type Viewer, type Visibility } from "./types.js";
import { ISSUE_GROUPS, issueCategory } from "./categories.js";
import type { IssueGroup } from "./types.js";

/**
 * Centre d'aide (base de connaissances).
 *
 * Les articles sont rédigés par le personnel support : c'est du contenu, pas des faits.
 * Le socle ci-dessous est fourni par la plateforme (source BASE) et décrit uniquement le
 * fonctionnement réel de nos procédures — jamais des promesses de délai ou de remboursement
 * qui ne seraient pas appliquées par ailleurs.
 */

export interface HelpArticle {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly group: IssueGroup | "PLATFORM";
  readonly summary: string;
  /** Corps en clair, paragraphes séparés par une ligne vide ; `## ` ouvre une sous-section. */
  readonly body: string;
  readonly relatedCategoryIds: readonly string[];
  readonly tags: readonly string[];
  readonly visibility: Visibility;
  readonly published: boolean;
  readonly source: "BASE" | "CUSTOM";
  readonly updatedAt: number;
  readonly updatedBy: string;
}

export interface HelpArticleInput {
  slug: string;
  title: string;
  group: HelpArticle["group"];
  summary: string;
  body: string;
  relatedCategoryIds?: readonly string[];
  tags?: readonly string[];
  published?: boolean;
}

const slugify = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

const BASE_ARTICLES: readonly HelpArticleInput[] = [
  {
    slug: "suivre-une-commande",
    title: "Suivre une commande",
    group: "ORDER",
    summary: "Où trouver le statut réel de votre commande et de chaque colis.",
    body: [
      "Chaque commande peut contenir plusieurs colis, un par vendeur.",
      "Ouvrez **Mes commandes**, puis la commande concernée : chaque colis affiche son étape réelle (confirmée, préparée, expédiée, en livraison, livrée).",
      "## Le suivi n'avance pas",
      "Un colis peut rester une journée sans nouvelle étape. Si le délai annoncé est dépassé, ouvrez une **réclamation livraison** plutôt que d'attendre : nous interrogeons le transporteur pour vous.",
    ].join("\n\n"),
  },
  {
    slug: "signaler-un-probleme",
    title: "Signaler un problème sur une commande",
    group: "ORDER",
    summary: "Comment ouvrir une réclamation et ce qui se passe ensuite.",
    body: [
      "Sur la commande concernée, choisissez **Signaler un problème**, puis le motif le plus proche de votre situation.",
      "Le dossier est transmis au support, qui peut solliciter le vendeur ou le transporteur. Vous suivez l'avancement dans **Support**, sans avoir à relancer.",
      "## Ce que nous vous demandons",
      "Décrivez les faits et joignez les éléments dont vous disposez (photos, captures). Ces éléments nous évitent des allers-retours — ils ne vous sont jamais imposés comme condition d'ouverture.",
    ].join("\n\n"),
  },
  {
    slug: "produit-non-conforme",
    title: "Produit non conforme ou endommagé",
    group: "ORDER",
    summary: "Les étapes d'examen d'un article non conforme, manquant ou abîmé.",
    body: [
      "Conservez l'article et son emballage jusqu'à la décision : ils peuvent être demandés comme preuve.",
      "Le support compare ce que vous décrivez avec la fiche produit réellement publiée et, si nécessaire, avec la déclaration du vendeur.",
      "## Décisions possibles",
      "Selon les faits : renvoi à vos frais, geste commercial, remplacement, ou remboursement. Une décision de remboursement est enregistrée dans le dossier puis exécutée par nos équipes financières ; le dossier indique la référence de l'opération.",
    ].join("\n\n"),
  },
  {
    slug: "paiement-debite-non-confirme",
    title: "Montant débité mais commande non confirmée",
    group: "PAYMENT",
    summary: "Que faire quand un débit apparaît sans commande confirmée.",
    body: [
      "N'ouvrez pas un second paiement. Ouvrez un dossier **Paiements** avec la référence de l'opération visible sur votre relevé.",
      "Nos équipes rapprochent l'opération du prestataire et de nos registres. S'il s'agit d'une autorisation (empreinte) non capturée, elle disparaît d'elle-même ; sinon un remboursement peut être décidé.",
    ].join("\n\n"),
  },
  {
    slug: "colis-perdu-ou-litige-livraison",
    title: "Colis perdu ou litige de livraison",
    group: "DELIVERY",
    summary: "Rôle du transporteur, preuves exigées et délais d'enquête.",
    body: [
      "Quand le suivi indique « livré » sans remise constatée, nous ouvrons une enquête auprès du transporteur : preuve (photo, signature, code de remise) et trajet sont examinés.",
      "## Ce que vous pouvez faire",
      "Vérifiez d'abord auprès du voisinage et de votre gardien. Si le colis reste introuvable, l'enquête détermine la responsabilité ; la décision (remplacement ou remboursement) dépend de son issue.",
    ].join("\n\n"),
  },
  {
    slug: "remboursements",
    title: "Comprendre les remboursements",
    group: "PAYMENT",
    summary: "Décision, exécution et délais réels d'un remboursement.",
    body: [
      "Un remboursement se déroule en deux temps : **décision** (enregistrée dans votre dossier, avec son motif) puis **exécution** (opération financière rattachée à une référence).",
      "Tant qu'aucune référence d'exécution n'apparaît, l'argent n'a pas été déplacé — le dossier est honnête sur ce point.",
      "## Délais",
      "Le délai d'arrivée sur votre moyen de paiement dépend du prestataire, pas de la plateforme. Nous ne promettons aucun délai que nous ne maîtrisons pas.",
    ].join("\n\n"),
  },
  {
    slug: "compte-et-securite",
    title: "Compte et sécurité",
    group: "ACCOUNT",
    summary: "Connexion impossible, activité suspecte, données personnelles.",
    body: [
      "En cas d'accès suspect, changez votre mot de passe et signalez-le immédiatement : ces dossiers sont traités en priorité et leur accès est restreint au personnel habilité.",
      "## Données personnelles",
      "Vous pouvez demander la consultation ou la correction de vos données. Les demandes touchant des données sensibles sont visibles uniquement du personnel autorisé.",
    ].join("\n\n"),
  },
  {
    slug: "litiges-et-mediation",
    title: "Litiges et médiation",
    group: "SELLER",
    summary: "Différence entre réclamation, litige et escalade.",
    body: [
      "Une **réclamation** corrige une commande précise. Un **litige** vous oppose à un vendeur sur l'interprétation des faits.",
      "Le support instruit d'abord le litige à l'amiable. En cas de désaccord persistant, il peut **escalader** au niveau supérieur, puis transmettre le cas à notre centre opérationnel pour une décision motivée.",
    ].join("\n\n"),
  },
  {
    slug: "comment-nous-traitons-les-dossiers",
    title: "Comment nous traitons les dossiers",
    group: "PLATFORM",
    summary: "Nos engagements de traitement, sans promesses trompeuses.",
    body: [
      "Chaque dossier possède un délai cible de première réponse et de résolution, fonction de sa gravité : un colis perdu est traité plus vite qu'une demande d'information.",
      "## Suspension de l'horloge",
      "Quand nous attendons une réponse de votre part ou de celle d'un vendeur, le compteur est mis en pause : ces délais ne sont pas retenus contre vous.",
      "Aucune décision financière n'est prise par une seule personne au-delà d'un seuil, et l'exécution est toujours séparée de la décision.",
    ].join("\n\n"),
  },
];

let seq = 0;
const nextId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * Registre des articles. `list(publicView=true)` ne renvoie que les articles publiés :
 * un brouillon n'est jamais exposé aux clients ni aux vendeurs.
 */
export class HelpCenter {
  private readonly byId = new Map<string, HelpArticle>();
  private readonly now: () => number;

  constructor(seed: boolean, now: () => number = () => Date.now()) {
    this.now = now;
    if (seed) this.seedBase();
  }

  private seedBase(): void {
    const t = 0;
    for (const a of BASE_ARTICLES) this.store(a, "BASE", "plateforme", t);
  }

  private store(input: HelpArticleInput, source: "BASE" | "CUSTOM", updatedBy: string, updatedAt: number): HelpArticle {
    const slug = slugify(input.slug || input.title);
    const existing = [...this.byId.values()].find((a) => a.slug === slug);
    if (existing && existing.source === "BASE" && source === "CUSTOM") {
      throw new Error(`Slug réservé au socle : ${slug}`);
    }
    const article: HelpArticle = {
      id: existing?.id ?? nextId("help"),
      slug,
      title: input.title.trim(),
      group: input.group,
      summary: input.summary.trim(),
      body: input.body.trim(),
      relatedCategoryIds: (input.relatedCategoryIds ?? []).filter((c) => issueCategory(c) !== undefined),
      tags: [...(input.tags ?? [])].map((t) => t.trim().toLowerCase()).filter(Boolean),
      visibility: "PUBLIC",
      published: input.published ?? existing?.published ?? true,
      source,
      updatedAt,
      updatedBy,
    };
    if (existing) this.byId.delete(existing.id);
    this.byId.set(article.id, article);
    return article;
  }

  list(opts: { publicView: boolean; group?: HelpArticle["group"]; q?: string }): HelpArticle[] {
    const q = opts.q?.trim().toLowerCase();
    return [...this.byId.values()]
      .filter((a) => (opts.publicView ? a.published : true))
      .filter((a) => (opts.group ? a.group === opts.group : true))
      .filter((a) => {
        if (!q) return true;
        return (`${a.title} ${a.summary} ${a.body} ${a.tags.join(" ")}`).toLowerCase().includes(q);
      })
      .sort((x, y) => (x.group === y.group ? x.title.localeCompare(y.title) : x.group.localeCompare(y.group)));
  }

  getBySlug(slug: string, publicView: boolean): SupportResult<HelpArticle> {
    const a = [...this.byId.values()].find((x) => x.slug === slug);
    if (!a) return fail("NOT_FOUND", "Article introuvable.");
    if (publicView && !a.published) return fail("NOT_FOUND", "Article introuvable.");
    return ok(a);
  }

  upsert(input: HelpArticleInput, editor: Viewer): SupportResult<HelpArticle> {
    if (input.title.trim().length < 3) return fail("INVALID_INPUT", "Titre trop court.");
    if (input.summary.trim().length < 3) return fail("INVALID_INPUT", "Résumé trop court.");
    if (input.body.trim().length < 20) return fail("INVALID_INPUT", "Contenu trop court.");
    if (input.group === "PLATFORM" && input.relatedCategoryIds?.length) {
      return fail("INVALID_INPUT", "Un article de plateforme ne se rattache pas à une catégorie de problème.");
    }
    try {
      const a = this.store(input, "CUSTOM", editor.name, this.now());
      return ok(a);
    } catch (e) {
      return fail("CONFLICT", e instanceof Error ? e.message : "Article refusé.");
    }
  }

  setPublished(id: string, published: boolean, editor: Viewer): SupportResult<HelpArticle> {
    const a = this.byId.get(id);
    if (!a) return fail("NOT_FOUND", "Article introuvable.");
    if (a.source === "BASE" && !published) return fail("FORBIDDEN", "Un article du socle ne peut pas être dépublié.");
    const next: HelpArticle = { ...a, published, updatedAt: this.now(), updatedBy: editor.name };
    this.byId.set(id, next);
    return ok(next);
  }

  /** Groupes utilisés pour construire les sommaires (public : ne liste que ceux qui ont du contenu). */
  groups(publicView: boolean): { group: HelpArticle["group"]; label: string; count: number }[] {
    const counts = new Map<HelpArticle["group"], number>();
    for (const a of this.byId.values()) {
      if (publicView && !a.published) continue;
      counts.set(a.group, (counts.get(a.group) ?? 0) + 1);
    }
    const all: HelpArticle["group"][] = [...(Object.keys(ISSUE_GROUPS) as IssueGroup[]), "PLATFORM"];
    return all
      .filter((g) => (counts.get(g) ?? 0) > 0)
      .map((g) => ({ group: g, label: g === "PLATFORM" ? "Fonctionnement de la plateforme" : ISSUE_GROUPS[g], count: counts.get(g) ?? 0 }));
  }
}
