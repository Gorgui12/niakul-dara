import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Analytics } from "@/components/Analytics";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { TestBanner } from "@/components/TestBanner";
import { JsonLd } from "@/lib/jsonld";
import { organizationLd, websiteLd } from "@/lib/seo";
import { SITE_NAME, SITE_TAGLINE, SITE_URL } from "@/lib/site";
import { Providers } from "./providers";
import { body, display } from "@/lib/fonts";
import { getCategories } from "@/lib/api";
import "./globals.css";

// Le menu est alimenté par le catalogue : rafraîchi au plus toutes les 60 s et invalidé par le webhook du catalogue.
export const revalidate = 60;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${SITE_NAME} — ${SITE_TAGLINE}`, template: `%s | ${SITE_NAME}` },
  description: "Marketplace multi-vendeurs dans la région de Dakar : téléphones, mode, maison et plus. Comparez, commandez en ligne et suivez votre livraison.",
  applicationName: SITE_NAME,
  openGraph: { type: "website", siteName: SITE_NAME, locale: "fr_SN" },
  twitter: { card: "summary_large_image" },
  ...(process.env["NEXT_PUBLIC_GSC_VERIFICATION"] ? { verification: { google: process.env["NEXT_PUBLIC_GSC_VERIFICATION"] } } : {}),
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1d52c9" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const categories = (await getCategories().catch(() => null)) ?? [];
  return (
    <html lang="fr" className={`${display.variable} ${body.variable}`}>
      <body>
        <a href="#contenu" className="sr-only z-50 rounded-ctl bg-white px-4 py-2 font-semibold text-ocean-800 focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Aller au contenu</a>
        <JsonLd data={organizationLd()} />
        <JsonLd data={websiteLd()} />
        <Providers>
          <div className="flex min-h-screen flex-col">
            <TestBanner />
            <Header initialCategories={categories} />
            <main id="contenu" className="container-page flex-1 py-6 sm:py-10">{children}</main>
            <Footer categories={categories} />
          </div>
          <Analytics />
        </Providers>
      </body>
    </html>
  );
}
