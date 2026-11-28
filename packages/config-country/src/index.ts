import type { CountryCode, CountryConfig } from "./types.js";
import { senegal } from "./senegal.js";

export * from "./types.js";
export { senegal } from "./senegal.js";

const registry = new Map<CountryCode, CountryConfig>([[senegal.country, senegal]]);

/** Résout la configuration d'un pays. Lève une erreur si le pays n'est pas activé. */
export function getCountryConfig(code: CountryCode): CountryConfig {
  const config = registry.get(code);
  if (!config) throw new Error(`Pays non configuré : ${code}`);
  return config;
}

export function listCountries(): readonly CountryCode[] {
  return [...registry.keys()];
}
