"use client";

import { Button } from "@/ui";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md rounded-panel border border-bad/30 bg-bad-bg p-6 text-center">
      <p className="font-display text-step-1 font-semibold text-bad">Un problème est survenu</p>
      <p className="mt-1 text-sm text-ink-soft">Le service est momentanément indisponible. Votre panier est conservé : réessayez dans quelques instants.</p>
      <Button variant="secondary" className="mt-4" onClick={reset}>Réessayer</Button>
    </div>
  );
}
