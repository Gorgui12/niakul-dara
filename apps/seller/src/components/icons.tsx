import type { LucideIcon } from "lucide-react";
import {
  Activity, AlertTriangle, ArrowLeft, ArrowLeftRight, ArrowRight, Award, BadgeCheck, Ban, Banknote, BarChart3, Bike, BookOpen, Boxes,
  Building2, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Coins, CreditCard, Download, ExternalLink, Eye, EyeOff,
  FileCheck2, FileSpreadsheet, FileText, FileUp, Filter, Flag, FolderOpen, FolderTree, Gauge, GitCompare, Globe, Hand, HelpCircle, History,
  Image, ImagePlus, Inbox, Info, KeyRound, Landmark, Layers, LayoutDashboard, LayoutGrid, LifeBuoy, Link2, ListChecks, ListTodo, Lock, LogIn,
  LogOut, MapPin, Menu, MessageSquareWarning, MessagesSquare, Navigation, Package, PackageCheck, PackageSearch, PackageX, Percent, Pencil,
  PiggyBank, Plus, Power, Receipt, ReceiptText, RefreshCw, RotateCcw, Route, Save, Scale, ScanSearch, ScrollText, Search, Send, ShieldAlert,
  ShieldCheck, ShieldX, ShoppingBag, ShoppingCart, SlidersHorizontal, Sparkles, Stamp, Star, Store, Tag, Tags, Timer, Trash2, TrendingDown,
  TrendingUp, Truck, Undo2, Upload, UserCheck, UserCog, UserMinus, UserPlus, Users, Wallet, Warehouse, Wrench, X, XCircle,
} from "lucide-react";

export const ICONS = {
  Activity, AlertTriangle, ArrowLeft, ArrowLeftRight, ArrowRight, Award, BadgeCheck, Ban, Banknote, BarChart3, Bike, BookOpen, Boxes,
  Building2, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Coins, CreditCard, Download, ExternalLink, Eye, EyeOff,
  FileCheck2, FileSpreadsheet, FileText, FileUp, Filter, Flag, FolderOpen, FolderTree, Gauge, GitCompare, Globe, Hand, HelpCircle, History,
  Image, ImagePlus, Inbox, Info, KeyRound, Landmark, Layers, LayoutDashboard, LayoutGrid, LifeBuoy, Link2, ListChecks, ListTodo, Lock, LogIn,
  LogOut, MapPin, Menu, MessageSquareWarning, MessagesSquare, Navigation, Package, PackageCheck, PackageSearch, PackageX, Percent, Pencil,
  PiggyBank, Plus, Power, Receipt, ReceiptText, RefreshCw, RotateCcw, Route, Save, Scale, ScanSearch, ScrollText, Search, Send, ShieldAlert,
  ShieldCheck, ShieldX, ShoppingBag, ShoppingCart, SlidersHorizontal, Sparkles, Stamp, Star, Store, Tag, Tags, Timer, Trash2, TrendingDown,
  TrendingUp, Truck, Undo2, Upload, UserCheck, UserCog, UserMinus, UserPlus, Users, Wallet, Warehouse, Wrench, X, XCircle,
};

export function Deco({ icon: Icon, size = 18, className }: { icon: LucideIcon; size?: number; className?: string }) {
  return <Icon size={size} strokeWidth={2} aria-hidden="true" focusable="false" className={className} />;
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const EXACT: Record<string, LucideIcon> = {
  "annuler": X,
  "fermer": X,
  "confirmer": Check,
  "ok": Check,
  "rechercher": Search,
  "filtrer": Filter,
  "reinitialiser": RotateCcw,
  "actualiser": RefreshCw,
  "rafraichir": RefreshCw,
  "precedent": ChevronLeft,
  "suivant": ChevronRight,
  "envoyer": Send,
  "prendre": Hand,
  "relacher": Undo2,
  "accepter": Check,
  "refuser": X,
  "rejeter": X,
  "resoudre": CheckCircle2,
  "exporter": Download,
  "importer": Upload,
  "publier": Eye,
  "mettre en brouillon": EyeOff,
  "creer": Plus,
  "retirer": Trash2,
};

const RULES: Array<[RegExp, LucideIcon]> = [
  [/deconnexion/, LogOut],
  [/verifier le fichier|verifier ce fichier/, ScanSearch],
  [/ajouter.*photo|televers.*photo|importer.*photo/, ImagePlus],
  [/exporter|telecharger|telechargement/, Download],
  [/jumia|csv|excel|tableur/, FileSpreadsheet],
  [/importer|import\b/, Upload],
  [/rapprochement/, GitCompare],
  [/rembours/, RotateCcw],
  [/litige|contentieux/, Scale],
  [/reclamation/, Flag],
  [/rupture|epuise/, PackageX],
  [/stock faible|stocks faibles|faible stock|seuil/, PackageSearch],
  [/suspend|bloque|bloquer|inactif|desactiver|desactive/, Ban],
  [/taux de refus|refus|rejet/, XCircle],
  [/echou|echec|expire|annule|annulation/, XCircle],
  [/supprimer|effacer/, Trash2],
  [/a traiter maintenant|actions prioritaires/, ListTodo],
  [/urgent|prioritaire|incident|alerte|signalement|anomalie|probleme/, AlertTriangle],
  [/en attente|attente|a traiter|non attribue|a examiner/, Clock],
  [/delai|mise a jour|mediane|duree/, Timer],
  [/panier moyen|panier/, ShoppingCart],
  [/commission/, Percent],
  [/versement|reversement|virement|prestataire/, Banknote],
  [/deja verse|^verser|^verse\b/, CheckCircle2],
  [/disponible|solde|portefeuille|tresorerie/, Wallet],
  [/finances?\b|^finance/, Wallet],
  [/paiement|encaissement/, CreditCard],
  [/pourcentage|taux d|pourcent/, Percent],
  [/ventes brutes|brut\b|chiffre d.affaires/, Coins],
  [/evolution|croissance|hausse|progression|tendance/, TrendingUp],
  [/baisse|recul/, TrendingDown],
  [/net regle|revenu|gain|montant|fonds|argent/, Coins],
  [/remettre|marquer prete|pret pour|collecte|expedie|expedition|prets/, PackageCheck],
  [/preparer|preparation|en preparation/, PackageSearch],
  [/etiquette|suivi detaille/, ScanSearch],
  [/colis/, Package],
  [/livraison|livreurs?\b|logistique|transport/, Truck],
  [/repartition|centre logistique|mission|affecter|reassigner|repartir/, Route],
  [/retour/, RotateCcw],
  [/commande/, ShoppingBag],
  [/arborescence/, FolderTree],
  [/categor/, Tags],
  [/rayon/, FolderOpen],
  [/entrepot/, Warehouse],
  [/stock|inventaire|mouvement|ajuster/, Boxes],
  [/variante|caracteristique|options/, SlidersHorizontal],
  [/photo|image|visuel/, Image],
  [/historique|chronologie|journal|audit/, ScrollText],
  [/personnel|equipe et roles|staff/, UserCog],
  [/role|permission/, KeyRound],
  [/mot de passe|securite/, Lock],
  [/session|reconnecter|connexion/, LogIn],
  [/acces|droits/, KeyRound],
  [/invitation|inviter/, UserPlus],
  [/boutique|vendeur|magasin|store/, Store],
  [/profil/, UserCog],
  [/utilisateur|client|acheteur|destinataire/, Users],
  [/support|assistance|ticket/, LifeBuoy],
  [/base d.aide|guide|documentation|contenu du centre/, BookOpen],
  [/message|echanges|messagerie/, MessagesSquare],
  [/assistant ia/, Sparkles],
  [/moderation|a moderer/, Stamp],
  [/approuver|approuve|valider|valide|validation/, CheckCircle2],
  [/verifier|controle|conformite/, FileCheck2],
  [/analyses?\b|analytique|statistique|performance/, BarChart3],
  [/tableau de bord|accueil|pilotage|apercu|vue d.ensemble/, LayoutDashboard],
  [/catalogue/, LayoutGrid],
  [/nouveau|nouvelle|ajouter|creer/, Plus],
  [/modifier|editer|changer/, Pencil],
  [/enregistrer|sauvegarder/, Save],
  [/decision/, Scale],
  [/description/, FileText],
  [/document|rapport|fichier/, FileText],
  [/avis|note moyenne|etoiles/, Star],
  [/ville|adresse|adresses|quartier|zone/, MapPin],
  [/periode|jours?\b|calendrier|fenetre|date/, CalendarDays],
  [/bonjour|bonsoir|bienvenue|a venir|prochainement/, Sparkles],
  [/etape|parcours|progression du dossier/, ListChecks],
  [/activite/, Activity],
  [/produit|article/, Package],
  [/compte/, Users],
];

export function iconForText(text: string, fallback: LucideIcon = Tag): LucideIcon {
  const s = norm(text);
  if (EXACT[s]) return EXACT[s];
  for (const [re, icon] of RULES) if (re.test(s)) return icon;
  return fallback;
}

export function toneForText(text: string): string {
  const s = norm(text);
  if (/rupture|epuise|echou|echec|refus|rejet|suspend|revoque|annule|expir|litige|incident|anomalie|urgent|depasse|compromise|non autorise|sensible/.test(s)) return "bg-red-50 text-red-700";
  if (/attente|faible|provisoire|fenetre|moderation|a traiter|prioritaire|a verifier|douteux|alerte|bloque|non attribue|estimation/.test(s)) return "bg-amber-50 text-amber-800";
  if (/paye|confirme|disponible|regle|valide|active|visible|en stock|livre|reussi|approuve|acceptation|intact|concordant|coherent|verse/.test(s)) return "bg-emerald-50 text-emerald-700";
  if (/commission|panier moyen|frais/.test(s)) return "bg-violet-50 text-violet-700";
  if (/colis|livraison|logistique|expedition|transit/.test(s)) return "bg-sky-50 text-sky-700";
  return "bg-brand-50 text-brand-700";
}
