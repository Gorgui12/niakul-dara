import { Suspense } from "react";
import type { Metadata } from "next";
import { NewTicket } from "./NewTicket";

export const metadata: Metadata = { title: "Ouvrir un dossier de support", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense fallback={<p role="status" className="text-sm text-ink-mute">Chargement…</p>}>
      <NewTicket />
    </Suspense>
  );
}
