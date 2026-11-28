import type { Inventory } from "@nakul/inventory";
import type { Marketplace } from "./marketplace.js";

/**
 * JEU D'ESSAI DE DÉVELOPPEMENT. Produits, prix, boutiques et comptes sont FICTIFS : ils n'existent que pour tester.
 * Ne jamais charger en production.
 */
export const DEV_PASSWORD = "dev-password-123";

export function seedDev(m: Marketplace, _inv: Inventory) {
  const admin = m.createUser("admin@nakul.test", DEV_PASSWORD, "Admin Dev", "ADMIN", "SUPER_ADMIN");
  // Équipe de test : un compte par rôle de personnel, pour vérifier la séparation des pouvoirs (mode test uniquement).
  m.createUser("operations@nakul.test", DEV_PASSWORD, "Responsable Opérations", "ADMIN", "OPERATIONS");
  m.createUser("moderateur@nakul.test", DEV_PASSWORD, "Modérateur Catalogue", "ADMIN", "CATALOG_MODERATOR");
  m.createUser("finance@nakul.test", DEV_PASSWORD, "Responsable Financier", "ADMIN", "FINANCE");
  m.createUser("support@nakul.test", DEV_PASSWORD, "Agent Support", "ADMIN", "SUPPORT");
  m.createUser("logistique@nakul.test", DEV_PASSWORD, "Responsable Logistique", "ADMIN", "LOGISTICS");
  m.createUser("auditeur@nakul.test", DEV_PASSWORD, "Auditeur Lecture Seule", "ADMIN", "AUDITOR");
  m.createUser("acheteur@nakul.test", DEV_PASSWORD, "Acheteur Test", "BUYER");
  const s1 = m.createUser("vendeur1@nakul.test", DEV_PASSWORD, "Vendeur Un", "SELLER");
  const s2 = m.createUser("vendeur2@nakul.test", DEV_PASSWORD, "Vendeur Deux", "SELLER");
  const s3 = m.createUser("vendeur3@nakul.test", DEV_PASSWORD, "Vendeur Trois (en attente)", "SELLER");
  const st1 = m.createStore(s1.id, "Maison Teranga (démo)", "Dakar", "APPROVED");
  const st2 = m.createStore(s2.id, "Atelier Baobab (démo)", "Thiès", "APPROVED");
  m.createStore(s3.id, "Boutique Nouvelle (démo)", "Saint-Louis", "PENDING");
  const s4 = m.createUser("vendeur4@nakul.test", DEV_PASSWORD, "Vendeur Quatre", "SELLER");
  const s5 = m.createUser("vendeur5@nakul.test", DEV_PASSWORD, "Vendeur Cinq", "SELLER");
  const st4 = m.createStore(s4.id, "Plateau Connect (démo)", "Dakar", "APPROVED");
  const st5 = m.createStore(s5.id, "Médina Style (démo)", "Dakar", "APPROVED");
  // Jeu de démonstration : plusieurs familles de produits, marques FICTIVES, aucune statistique ni avis inventé.
  type Extra = { brand?: string; attributes?: Record<string, string | number | boolean> };
  const mk = (owner: typeof s1, title: string, category: string, price: number, stock: number, dims: [number, number, number] | null, description: string, extra: Extra = {}) => {
    const p = m.createProduct(owner, { title, category, priceMinor: price, stock, description, dimensionsMm: dims ? { length: dims[0], width: dims[1], height: dims[2] } : null, ...extra });
    if (p.ok) m.adminModerate(admin, p.value.id, "APPROVED");
    return p;
  };
  const demo = "Exemple de produit de démonstration.";
  // Maison et ameublement (sous-catégories)
  mk(s1, "Canapé 3 places", "Salon", 285000, 5, [2100, 900, 850], demo, { attributes: { material: "Tissu", assembly_required: false } });
  mk(s1, "Table basse en bois", "Salon", 65000, 8, [1100, 600, 420], demo, { attributes: { material: "Bois" } });
  mk(s1, "Étagère murale", "Rangement", 32000, 2, [800, 250, 1800], demo);
  mk(s2, "Lit double 160 cm", "Chambre", 195000, 4, [2000, 1600, 400], demo, { attributes: { assembly_required: true } });
  mk(s2, "Armoire 2 portes", "Chambre", 175000, 3, [1000, 550, 2000], demo);
  mk(s2, "Chaise de salle à manger", "Cuisine", 18000, 24, [450, 480, 900], demo);
  // Téléphones, informatique, électroménager
  mk(s4, "Smartphone 128 Go", "Smartphones", 135000, 12, null, demo, { brand: "Sahel Mobile", attributes: { storage: "128 Go", ram: "6 Go", screen_inches: 6.5, condition: "Neuf", warranty_months: 12, color: "Noir" } });
  mk(s4, "Smartphone reconditionné 64 Go", "Smartphones", 70000, 6, null, demo, { brand: "Sahel Mobile", attributes: { storage: "64 Go", condition: "Reconditionné", warranty_months: 6 } });
  mk(s4, "Ordinateur portable 15 pouces", "Informatique", 320000, 4, null, demo, { brand: "Teranga Tech", attributes: { processor: "4 cœurs 2,4 GHz", ram: "8 Go", storage: "256 Go", screen_inches: 15.6, condition: "Neuf" } });
  mk(s4, "Casque audio sans fil", "Audio", 22000, 15, null, demo, { brand: "Teranga Tech", attributes: { condition: "Neuf", color: "Gris" } });
  mk(s4, "Réfrigérateur 2 portes", "Électroménager", 285000, 3, [600, 650, 1700], demo, { brand: "Baobab Home", attributes: { capacity: "250 L", energy_class: "B", power_w: 120, warranty_months: 24 } });
  // Mode, chaussures, beauté
  mk(s5, "Robe en wax", "Mode femme", 18000, 20, null, demo, { attributes: { size: "M", color: "Multicolore", material: "Coton" } });
  mk(s5, "Boubou homme brodé", "Mode homme", 35000, 10, null, demo, { attributes: { size: "L", color: "Bleu", material: "Bazin" } });
  mk(s5, "Baskets de ville", "Chaussures", 25000, 14, null, demo, { brand: "Médina Step", attributes: { shoe_size: 42, color: "Blanc" } });
  mk(s5, "Beurre de karité 250 ml", "Beauté", 4500, 40, null, demo, { attributes: { volume_ml: 250, skin_type: "Tous types" } });
  // Sports, jeux, livres, bébé, alimentation
  mk(s4, "Ballon de football taille 5", "Sports", 8000, 30, null, demo, { attributes: { sport: "Football" } });
  mk(s4, "Jeu de course pour console", "Jeux vidéo", 28000, 9, null, demo, { attributes: { platform: "PlayStation", genre: "Course", condition: "Neuf" } });
  mk(s5, "Roman en français", "Livres", 6000, 18, null, demo, { attributes: { language: "Français", author: "Auteur de démonstration" } });
  mk(s5, "Poussette pliable", "Bébé", 60000, 5, null, demo, { attributes: { age_range: "6-12 mois" } });
  mk(s5, "Thé vert 100 g", "Alimentation", 2500, 60, null, demo, { attributes: { net_weight_g: 100, organic: true } });
  // Un produit non modéré : visible uniquement dans l'admin et chez son vendeur.
  m.createProduct(s2, { title: "Bureau (en attente de modération)", category: "Bureau", priceMinor: 85000, stock: 3, description: "Démo : non visible tant qu'il n'est pas approuvé." });
  return { admin, sellers: [s1, s2, s3], stores: [st1, st2], extraStores: [st4, st5] };
}
