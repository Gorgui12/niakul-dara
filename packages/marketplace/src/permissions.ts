/**
 * Permissions du personnel ÑAKUL DARA. Le rôle « ADMIN » du compte dit seulement « membre du personnel » :
 * ce que la personne peut faire dépend de son rôle de personnel (`staffRole`). Un compte ADMIN sans rôle de personnel
 * n'a AUCUNE permission (moindre privilège par défaut). Toute vérification se fait côté serveur ; l'interface ne fait
 * que masquer ce que le serveur refuserait.
 */
export const STAFF_ROLES = ["SUPER_ADMIN", "OPERATIONS", "CATALOG_MODERATOR", "FINANCE", "SUPPORT", "LOGISTICS", "AUDITOR"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const PERMISSIONS = [
  "dashboard.view",
  "sellers.view",
  "sellers.decide",
  "catalog.view",
  "catalog.moderate",
  "catalog.categories",
  "orders.view",
  "orders.customer_data",
  "orders.escalate",
  "logistics.view",
  "logistics.manage",
  "finance.view",
  "finance.manage",
  "claims.view",
  "cases.handle",
  "support.articles",
  "audit.view",
  "access.view",
  "access.manage",
  "driver.access",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Permission réservée au rôle « livreur » : aucun rôle de personnel ne la reçoit. */
export const DRIVER_PERMISSION = "driver.access" as const;

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  SUPER_ADMIN: "Super administrateur",
  OPERATIONS: "Responsable des opérations",
  CATALOG_MODERATOR: "Modérateur catalogue",
  FINANCE: "Responsable financier",
  SUPPORT: "Agent de support",
  LOGISTICS: "Responsable logistique",
  AUDITOR: "Auditeur (lecture seule)",
};

export const ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  SUPER_ADMIN: PERMISSIONS,
  OPERATIONS: ["dashboard.view", "sellers.view", "sellers.decide", "catalog.view", "orders.view", "orders.customer_data", "orders.escalate", "logistics.view", "logistics.manage", "claims.view", "cases.handle"],
  CATALOG_MODERATOR: ["dashboard.view", "sellers.view", "catalog.view", "catalog.moderate", "catalog.categories"],
  FINANCE: ["dashboard.view", "orders.view", "finance.view", "finance.manage", "claims.view", "cases.handle"],
  SUPPORT: ["dashboard.view", "sellers.view", "orders.view", "orders.customer_data", "orders.escalate", "claims.view", "cases.handle", "support.articles"],
  LOGISTICS: ["dashboard.view", "orders.view", "orders.escalate", "logistics.view", "logistics.manage", "claims.view", "cases.handle"],
  // Lecture seule : aucune permission d'écriture, pas de données personnelles des clients.
  AUDITOR: ["dashboard.view", "sellers.view", "catalog.view", "orders.view", "logistics.view", "finance.view", "claims.view", "audit.view", "access.view"],
};

export function permissionsOf(role: StaffRole | undefined | null): readonly Permission[] {
  return role ? ROLE_PERMISSIONS[role] ?? [] : [];
}

export const can = (role: StaffRole | undefined | null, p: Permission): boolean => permissionsOf(role).includes(p);

/** Rôle du centre d'opérations (file de cas) correspondant au rôle de personnel ; null = ne traite pas les cas. */
export function opsRoleOf(role: StaffRole | undefined | null): "ADMIN" | "FINANCE" | "SUPPORT" | null {
  if (!can(role, "cases.handle")) return null;
  if (role === "SUPER_ADMIN" || role === "OPERATIONS") return "ADMIN";
  if (role === "FINANCE") return "FINANCE";
  return "SUPPORT";
}
