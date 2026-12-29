import { Card } from "@nakul/ui";
import type { LucideIcon } from "lucide-react";
import { Page } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";

const ITEM_ICONS: LucideIcon[] = [ICONS.SlidersHorizontal, ICONS.Percent, ICONS.Star, ICONS.MessagesSquare, ICONS.Scale, ICONS.Banknote, ICONS.FileCheck2, ICONS.UserCog, ICONS.Truck, ICONS.Send, ICONS.Sparkles];

/** Fonctions demandées mais NON disponibles : on dit ce qui manque, on ne simule rien. Contrats détaillés : docs/SELLER-CENTER.md. */
const ITEMS: Array<{ name: string; why: string; need: string }> = [
  { name: "Variantes (taille, couleur…)", why: "Le modèle produit ne gère qu'un prix et un stock par produit.", need: "Modèle de variantes avec SKU, prix, stock et image par variante." },
  { name: "Prix promotionnels et promotions", why: "Il n'existe pas de moteur de promotions côté plateforme.", need: "Moteur de promotions (plafonds, dates, périmètre) validé côté serveur." },
  { name: "Avis clients", why: "La boutique ne collecte pas encore d'avis.", need: "Collecte d'avis après livraison, modération, droit de réponse du vendeur." },
  { name: "Messagerie client", why: "Aucun service de messagerie n'existe.", need: "Conversations liées aux commandes, sans exposer les coordonnées privées." },
  { name: "Retours et litiges détaillés", why: "Seule la réclamation initiale du client est visible ; le traitement est fait par l'équipe.", need: "API de dossiers : messages, pièces justificatives, statut d'enquête, décision." },
  { name: "Demande de versement et historique", why: "Le registre enregistre les règlements mais l'API n'expose pas encore de retrait ni de moyen de versement.", need: "Moyens de versement vérifiés, demande de retrait, statuts et motifs d'échec, libération des fonds." },
  { name: "Documents de conformité (KYC)", why: "Aucun processus de vérification documentaire n'existe côté serveur.", need: "Dépôt de justificatifs, statuts, motifs de rejet, décision de l'équipe." },
  { name: "Équipe et rôles", why: "Un compte = un vendeur = une boutique.", need: "Membres, permissions par rôle contrôlées côté serveur, multi-boutiques." },
  { name: "Étiquettes d'expédition et suivi détaillé", why: "Le transporteur n'est pas encore intégré (collecte simulée en test).", need: "Intégration transporteur : étiquettes, références de suivi, événements, incidents." },
  { name: "Notifications en temps réel", why: "Les listes se rafraîchissent toutes les 15 secondes ; il n'y a ni push ni e-mail.", need: "Canal de notifications (e-mail/SMS/push) et préférences." },
  { name: "Assistant IA vendeur", why: "Aucun service d'IA n'est branché ; nous n'affichons pas de fausses analyses.", need: "Service backend avec droits stricts par vendeur, confirmation avant toute action." },
];

export function Soon() {
  return (
    <Page title="À venir">
      <p className="text-sm text-ink-soft">Ces fonctions ne sont <strong>pas disponibles aujourd'hui</strong>. Plutôt que de les simuler, voici précisément ce qui manque côté plateforme.</p>
      <ul className="grid gap-3 md:grid-cols-2">
        {ITEMS.map((i, idx) => (
          <li key={i.name}><Card className="h-full space-y-2 p-4"><div className="flex items-center gap-2.5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700"><Deco icon={ITEM_ICONS[idx] ?? ICONS.Sparkles} size={18} /></span><h2 className="font-semibold">{i.name}</h2></div><p className="text-sm text-ink-soft">{i.why}</p><p className="text-xs text-ink-mute"><strong>Nécessaire :</strong> {i.need}</p></Card></li>
        ))}
      </ul>
    </Page>
  );
}
