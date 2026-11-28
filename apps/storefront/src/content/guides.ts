/**
 * Guides éditoriaux. Chaque guide répond à une question réelle d'acheteur, sans promesse commerciale ni chiffre inventé.
 * Les liens internes pointent vers des URL qui existent (catégories résolues dynamiquement côté page).
 */
export interface Guide {
  slug: string;
  title: string;
  description: string;
  /** ISO 8601 : dates réelles de publication / dernière mise à jour du texte. */
  published: string;
  updated: string;
  categorySlugs: string[];
  sections: Array<{ heading: string; paragraphs: string[]; list?: string[] }>;
}

export const GUIDES: Guide[] = [
  {
    slug: "bien-choisir-un-smartphone-neuf-ou-reconditionne",
    title: "Bien choisir un smartphone, neuf ou reconditionné",
    description: "Stockage, mémoire, état et garantie : les points à vérifier sur la fiche avant d'acheter un téléphone.",
    published: "2026-10-14",
    updated: "2026-10-14",
    categorySlugs: ["telephones-electronique", "smartphones"],
    sections: [
      {
        heading: "Commencer par l'usage et le budget",
        paragraphs: ["Photos, réseaux sociaux, jeux, applications professionnelles : chaque usage ne demande pas la même puissance. Fixez un budget maximal avant de comparer les modèles, puis éliminez ce qui le dépasse."],
      },
      {
        heading: "Ce qu'il faut lire sur la fiche",
        paragraphs: ["Les vendeurs renseignent les caractéristiques qu'ils connaissent. Une information absente n'est pas une information négative : demandez-la au vendeur plutôt que de la supposer."],
        list: [
          "L'état : neuf, reconditionné ou occasion. Il change le prix mais aussi la durée de vie de la batterie.",
          "Le stockage : il se remplit vite avec les photos et les vidéos. Choisissez plus grand que votre besoin actuel.",
          "La mémoire vive : elle influence la fluidité quand plusieurs applications sont ouvertes.",
          "La garantie, si le vendeur l'indique, et ses conditions exactes.",
        ],
      },
      {
        heading: "Reconditionné : les questions à poser",
        paragraphs: ["Demandez ce qui a été vérifié ou remplacé, l'état de la batterie et la durée de garantie proposée. Comparez avec le prix du neuf pour juger si l'écart justifie le choix."],
      },
      {
        heading: "Accessoires",
        paragraphs: ["Vérifiez ce qui est fourni dans la boîte (chargeur, câble, écouteurs) avant d'acheter des accessoires séparés, et assurez-vous de la compatibilité du connecteur."],
      },
    ],
  },
  {
    slug: "choisir-sa-taille-vetements-et-chaussures",
    title: "Choisir sa taille en ligne : vêtements et chaussures",
    description: "Comment éviter les erreurs de taille quand on achète des vêtements ou des chaussures sans les essayer.",
    published: "2026-10-14",
    updated: "2026-10-14",
    categorySlugs: ["mode", "mode-femme", "mode-homme", "chaussures-maroquinerie"],
    sections: [
      {
        heading: "Partir de vos mesures",
        paragraphs: ["Les tailles varient d'une marque et d'un pays à l'autre. Mesurez-vous (tour de poitrine, de taille, de hanches ; longueur du pied pour les chaussures) et comparez avec les indications du vendeur plutôt qu'avec votre taille habituelle."],
      },
      {
        heading: "Ce que dit la fiche",
        paragraphs: ["La taille affichée est celle de l'article vendu. Si la fiche ne donne ni correspondance ni mesures, posez la question au vendeur avant de commander."],
        list: [
          "La matière : une matière qui ne s'étire pas demande d'être plus précis sur la taille.",
          "La coupe (ajustée, droite, ample), si elle est indiquée.",
          "Pour les chaussures, la pointure et, si possible, la longueur intérieure.",
        ],
      },
      {
        heading: "En cas de doute",
        paragraphs: ["Lisez les règles de retour avant d'acheter : elles précisent dans quels cas un article peut être retourné. En hésitant entre deux tailles, la question au vendeur reste la meilleure protection."],
      },
    ],
  },
  {
    slug: "mesurer-sa-piece-avant-d-acheter-des-meubles",
    title: "Mesurer sa pièce avant d'acheter des meubles",
    description: "Les mesures à prendre, dans quel ordre, et les erreurs qui obligent à renvoyer un meuble : de l'entrée de l'immeuble à l'emplacement final.",
    published: "2026-10-12",
    updated: "2026-10-12",
    categorySlugs: ["maison-ameublement", "salon", "chambre", "rangement"],
    sections: [
      {
        heading: "Pourquoi mesurer avant de commander",
        paragraphs: [
          "Un meuble qui ne passe pas la porte ou qui bloque une circulation est la première cause de déception à la livraison. Les dimensions publiées sur la fiche produit (longueur, largeur, hauteur) sont celles du meuble monté : elles servent à vérifier l'emplacement, mais aussi le trajet pour l'amener jusque-là.",
        ],
      },
      {
        heading: "Les mesures à prendre",
        paragraphs: ["Notez chaque valeur en centimètres et gardez la plus petite quand une dimension varie (une porte, un couloir)."],
        list: [
          "L'emplacement final : longueur, largeur et hauteur disponibles, en tenant compte des plinthes, prises et interrupteurs.",
          "Le dégagement autour du meuble : prévoyez de quoi ouvrir portes et tiroirs et circuler librement.",
          "Le trajet d'accès : largeur de la porte d'entrée, des couloirs, des portes intérieures et des virages d'escalier ou d'ascenseur.",
          "La hauteur sous plafond, surtout pour une armoire ou une étagère haute.",
        ],
      },
      {
        heading: "Comparer avec la fiche produit",
        paragraphs: [
          "Comparez chaque mesure de votre pièce aux dimensions de la fiche. Pour un meuble long, c'est la diagonale qui décide souvent : un meuble peut passer en l'inclinant si la hauteur de la porte est supérieure à sa plus grande dimension.",
          "Si une dimension est absente de la fiche, contactez le vendeur avant de commander plutôt que de supposer.",
        ],
      },
      {
        heading: "Marquer l'emplacement au sol",
        paragraphs: [
          "Dessinez l'emprise du meuble avec du ruban adhésif de peintre, puis marchez autour. Vous verrez immédiatement si le passage reste confortable. Faites de même pour la zone d'ouverture des portes.",
        ],
      },
    ],
  },
  {
    slug: "comment-choisir-un-canape",
    title: "Comment choisir un canapé pour son salon",
    description: "Dimensions, nombre de places, tissu, structure : les critères qui comptent vraiment pour choisir un canapé adapté à votre pièce et à votre usage.",
    published: "2026-10-12",
    updated: "2026-10-12",
    categorySlugs: ["salon"],
    sections: [
      {
        heading: "Commencez par la pièce, pas par le modèle",
        paragraphs: [
          "Mesurez l'emplacement et le trajet d'accès (voir notre guide de mesure) avant de regarder les modèles. Un canapé trois places mesure souvent plus de deux mètres de long : vérifiez que le reste de la pièce garde un passage confortable.",
        ],
      },
      {
        heading: "Le nombre de places et l'usage",
        paragraphs: [
          "Comptez les personnes qui s'assoient réellement en même temps, pas le maximum théorique. Un canapé dont l'assise est profonde convient à la détente ; une assise plus ferme et plus haute est plus facile pour se relever.",
        ],
      },
      {
        heading: "Tissu et entretien",
        paragraphs: [
          "Dans un climat chaud, un tissu qui respire est généralement plus confortable qu'une matière synthétique qui retient la chaleur. Si le canapé est exposé à la poussière ou aux enfants, privilégiez un revêtement facile à nettoyer et demandez au vendeur si les housses sont déhoussables.",
        ],
      },
      {
        heading: "Ce qu'il faut demander au vendeur",
        paragraphs: ["Avant de commander, vérifiez ces points sur la fiche produit ou auprès du vendeur :"],
        list: [
          "Les dimensions exactes et si le canapé se démonte pour passer une porte étroite.",
          "La matière du revêtement et de la structure.",
          "Le délai de préparation et les modalités de livraison.",
          "Les conditions de retour (voir la page Retours et remboursements).",
        ],
      },
    ],
  },
];

export const getGuide = (slug: string) => GUIDES.find((g) => g.slug === slug);
export const guidesForCategory = (categorySlug: string) => GUIDES.filter((g) => g.categorySlugs.includes(categorySlug));
