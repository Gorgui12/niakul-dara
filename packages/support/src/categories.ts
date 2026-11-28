import type { IssueGroup, Priority, TicketType } from "./types.js";

/**
 * Catégories de problèmes : communes à toutes les rayons de la marketplace généraliste.
 * Le module ne dépend d'aucune catégorie de produits : une même famille de litige couvre
 * l'électronique, le textile, la maison… Seuls les éléments de preuve attendus changent,
 * et ils sont des indications (jamais des conditions imposées au client).
 *
 * La liste est une CONFIGURATION : l'ajout d'un motif ne demande aucune modification de code
 * ailleurs que dans ce fichier (libellés, routage et priorité par défaut suivent).
 */

export interface IssueCategory {
  readonly id: string;
  readonly group: IssueGroup;
  readonly label: string;
  /** Explication courte affichée dans le formulaire. */
  readonly hint: string;
  /** Type de dossier créé par défaut. */
  readonly type: TicketType;
  /** Une commande identifiable est-elle nécessaire pour ouvrir ce dossier ? */
  readonly requiresOrder: boolean;
  /** Dossier sensible : accès restreint aux permissions « orders.customer_data ». */
  readonly sensitive: boolean;
  readonly priority: Priority;
  /** Pièces souvent utiles (indicatif, affiché comme aide, jamais comme obligation). */
  readonly evidence: readonly string[];
  /** Mots-clés utilisés par la suggestion automatique (règles locales, pas d'IA). */
  readonly keywords: readonly string[];
}

export const ISSUE_GROUPS: Record<IssueGroup, string> = {
  ORDER: "Commandes et produits",
  PAYMENT: "Paiements et finances",
  DELIVERY: "Livraison et logistique",
  SELLER: "Vendeurs et comportement",
  ACCOUNT: "Compte, sécurité et assistance",
};

const C = (
  id: string, group: IssueGroup, label: string, hint: string, extra: Partial<IssueCategory> = {},
): IssueCategory => ({
  id, group, label, hint,
  type: group === "ACCOUNT" && !extra.type ? "REQUEST" : "CLAIM",
  requiresOrder: group !== "ACCOUNT",
  sensitive: false,
  priority: "NORMAL",
  evidence: [],
  keywords: [],
  ...extra,
});

export const ISSUE_CATEGORIES: readonly IssueCategory[] = [
  // ───── Commandes et produits ─────
  C("ORDER_NOT_RECEIVED", "ORDER", "Commande non reçue", "La commande est terminée ou expédiée mais rien ne vous est parvenu.", {
    evidence: ["Preuve de livraison du colis", "Échange avec le livreur"], keywords: ["pas reçu", "jamais reçu", "colis absent", "non livré"],
  }),
  C("ITEM_MISSING", "ORDER", "Produit manquant", "Un article payé ne se trouve pas dans le colis reçu.", {
    evidence: ["Photo du colis ouvert et de son contenu"], keywords: ["manquant", "il manque", "incomplet", "pas dans le colis"],
  }),
  C("ITEM_WRONG", "ORDER", "Produit incorrect", "Vous avez reçu un article différent de celui commandé.", {
    evidence: ["Photo de l'article reçu", "Référence de la commande"], keywords: ["mauvais article", "autre produit", "erreur d'envoi", "pas le bon"],
  }),
  C("ITEM_DAMAGED", "ORDER", "Produit endommagé", "L'article est cassé, déchiré ou abîmé à la réception.", {
    evidence: ["Photo de l'article et de l'emballage"], keywords: ["abîmé", "cassé", "endommagé", "cassure", "fissure", "éclaté"],
  }),
  C("NOT_AS_DESCRIBED", "ORDER", "Produit non conforme à la description", "Le produit ne correspond pas à ce qui était annoncé sur la fiche.", {
    evidence: ["Capture de la fiche produit", "Photo du produit reçu"], keywords: ["non conforme", "différent de la description", "ne correspond pas", "trompeur"],
  }),
  C("COUNTERFEIT_SUSPECTED", "ORDER", "Produit suspect ou contrefait", "Vous pensez qu'il s'agit d'un produit contrefait ou non authentique.", {
    priority: "HIGH", evidence: ["Photos du produit et de ses marqueques", "Numéros de série"], keywords: ["contrefait", "faux", "copie", "imitation", "arnaque"],
  }),
  C("QUALITY_ISSUE", "ORDER", "Problème de qualité", "L'article fonctionne mal ou présente un défaut de fabrication.", {
    evidence: ["Vidéo ou photo du défaut"], keywords: ["défaut", "qualité", "ne fonctionne pas", "panne", "tient pas"],
  }),
  C("VARIANT_MISMATCH", "ORDER", "Variante, taille ou configuration incorrecte", "La taille, la couleur ou la configuration reçue ne correspond pas à votre choix.", {
    evidence: ["Photo de l'article avec l'étiquette"], keywords: ["taille", "couleur", "variante", "configuration", "mauvaise taille"],
  }),
  C("ORDER_CANCELLED", "ORDER", "Commande annulée ou bloquée", "Votre commande a été annulée, refusée ou semble bloquée.", {
    keywords: ["annulée", "refusée", "bloquée", "jamais traitée"],
  }),
  C("MULTI_SELLER_ISSUE", "ORDER", "Problème lié à une commande multivendeur", "Plusieurs colis concernés, un seul suivi à clarifier.", {
    keywords: ["plusieurs vendeurs", "multivendeur", "plusieurs colis"],
  }),

  // ───── Paiements et finances ─────
  C("PAYMENT_REFUSED", "PAYMENT", "Paiement refusé", "Le paiement a été refusé par le prestataire.", {
    requiresOrder: false, keywords: ["refusé", "refus", "carte refusée", "paiement refusé"],
  }),
  C("DEBITED_NOT_CONFIRMED", "PAYMENT", "Montant débité mais commande non confirmée", "Vous pensez avoir été débité alors que la commande reste « en attente ».", {
    priority: "HIGH", evidence: ["Relevé ou capture du débit"], keywords: ["débité", "prélevé", "payé mais", "argent pris"],
  }),
  C("PAYMENT_PENDING", "PAYMENT", "Paiement en attente", "Le paiement reste « en attente » et la commande n'avance pas.", {
    keywords: ["en attente", "toujours en attente", "paiement bloqué", "pas confirmé"],
  }),
  C("PAYMENT_DUPLICATE", "PAYMENT", "Paiement effectué en double", "Deux débits ont été enregistrés pour une même commande.", {
    priority: "HIGH", evidence: ["Relevé des deux opérations"], keywords: ["double", "deux fois", "débité deux fois", "doublon"],
  }),
  C("AMOUNT_DISPUTED", "PAYMENT", "Montant contesté", "Le montant payé ne correspond pas à ce que vous attendiez.", {
    priority: "HIGH", keywords: ["montant", "trop payé", "montant incorrect", "prix différent"],
  }),
  C("REFUND_EXPECTED", "PAYMENT", "Remboursement attendu", "Un remboursement vous a été annoncé ou décidé et vous ne l'avez pas reçu.", {
    priority: "HIGH", keywords: ["remboursement", "remboursé", "toujours pas remboursé", "rendre l'argent"],
  }),
  C("AMOUNT_MISMATCH", "PAYMENT", "Écart entre montant attendu et montant enregistré", "Les montants affichés et enregistrés ne concordent pas.", {
    keywords: ["écart", "différence de montant", "incohérence"],
  }),
  C("TRANSACTION_QUESTION", "PAYMENT", "Question sur une transaction", "Une opération vous interroge et vous souhaitez des précisions.", {
    requiresOrder: false, type: "REQUEST", keywords: ["transaction", "opération", "facture", "reçu"],
  }),

  // ───── Livraison et logistique ─────
  C("LATE_DELIVERY", "DELIVERY", "Livraison en retard", "La livraison dépasse le délai annoncé ou suivi.", {
    priority: "HIGH", keywords: ["retard", "en retard", "tard", "pas encore livré", "délai dépassé"],
  }),
  C("PARCEL_LOST", "DELIVERY", "Colis perdu", "Le suivi n'évolue plus et le colis est introuvable.", {
    priority: "URGENT", evidence: ["Capture du suivi"], keywords: ["perdu", "introuvable", "plus de suivi", "disparu"],
  }),
  C("PARCEL_DAMAGED", "DELIVERY", "Colis endommagé", "Le colis est arrivé abîmé, ouvert ou mouillé.", {
    evidence: ["Photos du colis avant ouverture"], keywords: ["colis abîmé", "colis cassé", "emballage", "mouillé", "ouvert"],
  }),
  C("DELIVERED_NOT_RECEIVED", "DELIVERY", "Livraison déclarée effectuée mais non reçue", "Le suivi indique « livré » alors que vous n'avez rien reçu.", {
    priority: "URGENT", evidence: ["Preuve de livraison communiquée", "Photo de la zone de livraison"], keywords: ["livré mais pas reçu", "déclaré livré", "je n'ai rien reçu"],
  }),
  C("ADDRESS_ISSUE", "DELIVERY", "Adresse ou coordonnées incorrectes", "L'adresse ou le téléphone utilisé par le livreur était erroné.", {
    keywords: ["adresse", "téléphone", "coordonnées", "mauvaise adresse"],
  }),
  C("DRIVER_CONTACT", "DELIVERY", "Problème de contact avec le livreur", "Le livreur ne vous joint pas ou le contact a échoué.", {
    keywords: ["livreur", "joindre", "appels", "contact livreur"],
  }),
  C("DELIVERY_ATTEMPT_DISPUTED", "DELIVERY", "Tentative de livraison contestée", "Une tentative est annoncée alors que personne n'était présent ou refusée à tort.", {
    evidence: ["Précisions sur la tentative"], keywords: ["tentative", "passage", "personne absent", "livraison refusée"],
  }),
  C("PICKUP_RETURN_ISSUE", "DELIVERY", "Problème de collecte ou de retour", "Une collecte ou un retour vendeur se passe mal.", {
    keywords: ["collecte", "retour vendeur", "enlèvement", "ramassage"],
  }),
  C("PROOF_DISPUTE", "DELIVERY", "Litige sur la preuve de livraison", "La preuve de livraison présentée vous semble erronée ou insuffisante.", {
    priority: "HIGH", evidence: ["Preuve communiquée par le transporteur"], keywords: ["preuve", "signature", "photo de livraison", "code de remise"],
  }),

  // ───── Vendeurs et comportement ─────
  C("SELLER_UNREACHABLE", "SELLER", "Vendeur injoignable", "Le vendeur ne répond plus depuis plusieurs jours.", {
    priority: "HIGH", keywords: ["injoignable", "ne répond pas", "silencieux", "aucune réponse"],
  }),
  C("ABUSIVE_CANCELLATION", "SELLER", "Annulation abusive présumée", "Le vendeur a annulé votre commande sans raison valable selon vous.", {
    keywords: ["annulé par le vendeur", "annulation", "a annulé"],
  }),
  C("MISLEADING_INFO", "SELLER", "Informations trompeuses", "Les informations du vendeur vous ont induit en erreur.", {
    keywords: ["trompeur", "mensonge", "fausse annonce", "informations fausses"],
  }),
  C("PREPARATION_ISSUE", "SELLER", "Problème de préparation", "La préparation du colis prend du retard ou contient des erreurs.", {
    keywords: ["préparation", "expédition", "emballage vendeur", "délai vendeur"],
  }),
  C("FRAUD_SUSPECTED", "SELLER", "Suspicion de fraude", "Vous suspectez une activité frauduleuse d'un vendeur.", {
    sensitive: true, priority: "URGENT", type: "DISPUTE", keywords: ["fraude", "arnaque", "escroquerie", "soupçonne"],
  }),
  C("MISCONDUCT", "SELLER", "Comportement inapproprié", "Propos ou comportement inacceptable d'un vendeur.", {
    sensitive: true, priority: "HIGH", type: "DISPUTE", keywords: ["inapproprié", "insulte", "comportement", "menace"],
  }),
  C("COMMERCIAL_DISPUTE", "SELLER", "Désaccord commercial", "Un désaccord sur les terms de la vente nécessite une médiation.", {
    type: "DISPUTE", priority: "HIGH", keywords: ["désaccord", "médiation", "litige commercial", "conteste"],
  }),

  // ───── Compte, sécurité et assistance ─────
  C("LOGIN_ISSUE", "ACCOUNT", "Problème de connexion", "Vous n'arrivez pas à vous connecter à votre compte.", {
    requiresOrder: false, keywords: ["connexion", "mot de passe", "login", "connecter"],
  }),
  C("SUSPICIOUS_ACCESS", "ACCOUNT", "Accès non autorisé suspect", "Vous constatez une connexion ou une activité qui ne vient pas de vous.", {
    requiresOrder: false, sensitive: true, priority: "URGENT", type: "INCIDENT", keywords: ["intrus", "connexion suspecte", "piraté", "compte introuvable"],
  }),
  C("ACCOUNT_COMPROMISED", "ACCOUNT", "Compte potentiellement compromis", "Votre compte ou vos données ont pu être utilisés par un tiers.", {
    requiresOrder: false, sensitive: true, priority: "URGENT", type: "INCIDENT", keywords: ["compromis", "piratage", "volé", "urgently"],
  }),
  C("TECHNICAL_ISSUE", "ACCOUNT", "Problème technique", "Un dysfonctionnement de la plateforme vous empêche d'avancer.", {
    requiresOrder: false, keywords: ["bug", "erreur", "plantage", "technique", "ne marche pas"],
  }),
  C("CONTENT_REPORT", "ACCOUNT", "Signalement de contenu", "Un contenu, une fiche produit ou un message doit être examiné.", {
    requiresOrder: false, keywords: ["signaler", "contenu", "message", "photo inappropriée"],
  }),
  C("GENERAL_INQUIRY", "ACCOUNT", "Demande générale", "Une question générale sur la plateforme ou vos commandes.", {
    requiresOrder: false, type: "REQUEST", priority: "LOW", keywords: ["question", "information", "comment", "savoir"],
  }),
  C("OTHER", "ACCOUNT", "Autre motif", "Votre situation ne rentre dans aucune autre catégorie.", {
    requiresOrder: false, type: "REQUEST", priority: "LOW", keywords: [],
  }),
];

const BY_ID = new Map(ISSUE_CATEGORIES.map((c) => [c.id, c]));

export const issueCategory = (id: string): IssueCategory | undefined => BY_ID.get(id);
export const categoriesOfGroup = (g: IssueGroup): IssueCategory[] => ISSUE_CATEGORIES.filter((c) => c.group === g);
