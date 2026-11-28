"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { analyticsEnabled, readConsent, writeConsent, type Consent } from "@/lib/analytics";

const GA = process.env["NEXT_PUBLIC_GA_ID"];

/** Charge la mesure uniquement après consentement. Sans NEXT_PUBLIC_GA_ID, ni script ni bandeau. */
export function Analytics() {
  const [consent, setConsent] = useState<Consent>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const sync = () => setConsent(readConsent());
    sync();
    setReady(true);
    window.addEventListener("nakul-consent", sync);
    return () => window.removeEventListener("nakul-consent", sync);
  }, []);
  if (!analyticsEnabled() || !ready) return null;
  return (
    <>
      {consent === "granted" && GA && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA)}`} strategy="afterInteractive" />
          <Script id="ga-init" strategy="afterInteractive">{`window.dataLayer=window.dataLayer||[];window.gtag=function(){window.dataLayer.push(arguments)};gtag('js',new Date());gtag('config',${JSON.stringify(GA)},{anonymize_ip:true});`}</Script>
        </>
      )}
      {consent === null && (
        <div role="region" aria-label="Mesure d'audience" aria-live="polite" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white p-4 shadow-pop">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-sm text-ink-soft">Nous mesurons l'audience du site de façon anonymisée pour l'améliorer. Vous pouvez refuser : le site fonctionne de la même manière.</p>
            <div className="flex gap-2">
              <button className="min-h-11 rounded-ctl border border-line-strong px-4 text-sm font-semibold" onClick={() => writeConsent("denied")}>Refuser</button>
              <button className="min-h-11 rounded-ctl bg-ocean-600 px-4 text-sm font-semibold text-white hover:bg-ocean-700" onClick={() => writeConsent("granted")}>Accepter</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
