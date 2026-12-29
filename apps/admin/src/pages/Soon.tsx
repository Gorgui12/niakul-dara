import { Card } from "@nakul/ui";
import { Page } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";

const ITEM_ICONS = [ICONS.GitCompare, ICONS.Banknote, ICONS.RotateCcw, ICONS.Scale, ICONS.LifeBuoy, ICONS.Flag, ICONS.FileCheck2, ICONS.Truck, ICONS.UserPlus, ICONS.Send, ICONS.Sparkles];

/** Fonctions demandées mais NON disponibles : on dit ce qui manque, on ne simule rien. Détail : docs/ADMIN-CENTER.md. */
const ITEMS: Array<{ name: string; why: string; need: string }> = [
  { name: "Rapprochement avec le prestataire de paiement", why: "La logique de comparaison existe côté serveur, mais aucun relevé du prestataire n'est importé ni exposé.", need: "Import (fichier ou API) du relevé PayDunya et route de rapprochement ; permission et audit dédiés." },
  { name: "Versements aux vendeurs", why: "Le registre connaît les montants dus, mais l'API ne gère ni demande de versement, ni moyen de versement, ni exécution.", need: "Moyens de versement vérifiés, demandes, approbation à deux personnes, exécution via l'intégration du prestataire avec confirmation, retenues motivées." },
  { name: "Retours et remboursements", why: "Les modules de retours et de remboursement existent en bibliothèque mais ne sont pas branchés à l'API ni aux commandes.", need: "Branchement du service de retours/remboursements, remboursement idempotent par le processus financier officiel, permissions de décision et d'exécution séparées." },
  { name: "Circuit complet de litige", why: "Seule la réclamation initiale du client existe ; preuves, réponses, décision, appel et remboursement ne sont pas exposés.", need: "Branchement du service de litiges, dépôt de pièces sécurisé, messages visibles par partie, décisions tracées." },
  { name: "Support client et tickets", why: "Aucun modèle de ticket, de note interne ni de message n'existe.", need: "Tickets avec catégories, priorité, assignation, messages publics séparés des notes internes, pièces jointes." },
  { name: "Produits signalés par les clients", why: "Aucun mécanisme de signalement n'existe côté boutique.", need: "Signalement client, file dédiée, lien avec la modération." },
  { name: "Documents de vérification des vendeurs (KYC)", why: "Aucun dépôt de justificatifs ni critère de conformité n'est défini par le produit.", need: "Exigences métier, dépôt de documents, statuts, motifs ; décision du produit requise." },
  { name: "Transporteur, suivi et incidents détaillés", why: "Aucune intégration transporteur réelle (collecte simulée en test).", need: "Intégration : étiquettes, références de suivi, événements, retards, affectation d'équipe." },
  { name: "Invitation de nouveaux membres du personnel", why: "Pas de service d'e-mail ni de flux d'invitation ; les comptes de personnel sont créés hors interface.", need: "Invitation par e-mail avec définition du mot de passe, expiration, double validation." },
  { name: "Notifications et alertes poussées", why: "Les priorités du tableau de bord sont calculées à l'affichage ; aucun canal e-mail/SMS/push ni état de traitement persistant.", need: "Canal de notification, seuils configurables, accusé de traitement, dédoublonnage." },
  { name: "Assistant IA opérationnel", why: "Aucun service d'IA n'est branché ; nous n'affichons pas de fausses analyses.", need: "Service backend avec droits par rôle, suggestions marquées comme telles, aucune action financière sans autorisation explicite." },
];

export function Soon() {
  return (
    <Page title="Fonctions à venir">
      <p className="text-sm text-ink-soft">Ces fonctions ne sont <strong>pas disponibles aujourd'hui</strong>. Plutôt que de les simuler, voici précisément ce qui manque.</p>
      <ul className="grid gap-3 md:grid-cols-2">
        {ITEMS.map((i, idx) => <li key={i.name}><Card className="h-full space-y-2 p-4"><div className="flex items-center gap-2.5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700"><Deco icon={ITEM_ICONS[idx] ?? ICONS.Sparkles} size={18} /></span><h2 className="font-semibold">{i.name}</h2></div><p className="text-sm text-ink-soft">{i.why}</p><p className="text-xs text-ink-mute"><strong>Nécessaire :</strong> {i.need}</p></Card></li>)}
      </ul>
    </Page>
  );
}
