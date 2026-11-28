import localFont from "next/font/local";

/** Polices auto-hébergées (aucune requête vers un tiers) : une famille d'affichage et une famille de texte, variables, sous-ensemble latin. */
export const display = localFont({ src: "../fonts/bricolage-grotesque-latin-wght-normal.woff2", variable: "--font-display", weight: "200 800", display: "swap" });
export const body = localFont({ src: "../fonts/public-sans-latin-wght-normal.woff2", variable: "--font-body", weight: "100 900", display: "swap" });
