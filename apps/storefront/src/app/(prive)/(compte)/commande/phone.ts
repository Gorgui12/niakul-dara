/** Téléphone : validation souple. On retire espaces, points, tirets et parenthèses ; 8 à 15 chiffres, « + » ou « 00 » initial accepté (numéros sénégalais ou étrangers). */
export const phoneDigits = (s: string) => s.replace(/[\s.\-()]/g, "");
export const phoneOk = (s: string) => /^(\+|00)?[0-9]{8,15}$/.test(phoneDigits(s));
