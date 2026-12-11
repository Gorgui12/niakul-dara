"use client";

import { useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError } from "@nakul/api-client";
import { useApi, useMe } from "@nakul/ui";
import { useCart } from "@/cart";
import { track } from "@/lib/analytics";
import { Alert, Button, ButtonLink, Card, EmptyState, ErrorState, Loading, Price, TextArea, TextField } from "@/ui";

import { phoneDigits, phoneOk } from "./phone";

const schema = z.object({
  fullName: z.string().trim().min(1, "Indiquez le nom du destinataire").max(100),
  phone: z.string().trim().refine(phoneOk, "Numéro invalide : 8 à 15 chiffres, par exemple 77 123 45 67"),
  city: z.string().trim().min(1, "Indiquez la ville").max(100),
  line: z.string().trim().min(3, "Indiquez le quartier, la rue ou un repère").max(160),
  notes: z.string().trim().max(120, "120 caractères au maximum").optional(),
});
type Values = z.infer<typeof schema>;

export function Checkout() {
  const api = useApi();
  const cart = useCart();
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const items = cart.items;
  // Même clé tant que le contenu du panier ne change pas : un double clic ou un rejeu réseau ne crée qu'UNE commande.
  const sig = useMemo(() => JSON.stringify(items.map((i) => [i.productId, i.quantity]).sort()), [items]);
  const keyRef = useRef<{ sig: string; key: string }>({ sig: "", key: "" });
  if (keyRef.current.sig !== sig) keyRef.current = { sig, key: crypto.randomUUID() };
  const lines = useMemo(() => items.map((i) => ({ productId: i.productId, quantity: i.quantity })), [items]);

  const cfg = useQuery({ queryKey: ["config"], queryFn: () => api.config() });
  const quote = useQuery({ queryKey: ["quote", lines.map((i) => [i.productId, i.quantity])], queryFn: () => api.quote(lines), enabled: items.length > 0, retry: false });
  const { register, handleSubmit, getValues, setValue, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { fullName: "", city: "Dakar" } });
  // Le profil arrive après le premier rendu : on préremplit le nom sans écraser une saisie en cours.
  useEffect(() => { if (me.data && !getValues("fullName")) setValue("fullName", me.data.name); }, [me.data, getValues, setValue]);

  useEffect(() => {
    if (quote.data) track("begin_checkout", { currency: quote.data.currency, value: quote.data.totalMinor });
  }, [quote.data?.totalMinor]); // eslint-disable-line react-hooks/exhaustive-deps

  const place = useMutation({
    mutationFn: (v: Values) => api.checkout({ items: lines, address: { fullName: v.fullName, phone: phoneDigits(v.phone), city: v.city, line: v.notes ? `${v.line} — ${v.notes}` : v.line } }, keyRef.current.key),
    onSuccess: (order) => {
      cart.clear();
      void qc.invalidateQueries({ queryKey: ["orders"] });
      // Paiement réel (Wave/Orange Money) : on quitte la boutique pour la page du prestataire.
      if (order.paymentUrl) { window.location.assign(order.paymentUrl); return; }
      router.replace(`/commandes/${order.id}`);
    },
    onError: (e) => track("checkout_error", { code: e instanceof ApiError ? e.code : "NETWORK" }),
  });

  if (items.length === 0) return <EmptyState title="Votre panier est vide" action={<ButtonLink href="/categories">Parcourir les catégories</ButtonLink>} />;
  if (quote.isLoading || cfg.isLoading) return <Loading />;
  if (quote.isError) return <ErrorState title="Impossible de calculer votre commande" error={quote.error} onRetry={() => void quote.refetch()} />;
  if (cfg.isError) return <ErrorState error={cfg.error} onRetry={() => void cfg.refetch()} />;
  const qt = quote.data!;
  const paymentsOk = cfg.data!.paymentsAvailable;
  const err = place.error;
  const expired = err instanceof ApiError && err.status === 401;
  const conflict = err instanceof ApiError && (err.code === "OUT_OF_STOCK" || err.code === "CONFLICT" || err.code === "NOT_FOUND");

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
      <form className="space-y-5" onSubmit={handleSubmit((v) => place.mutate(v))} noValidate aria-label="Livraison et paiement">
        <h1 className="font-display text-step-2 font-bold">Livraison et paiement</h1>
        <div aria-live="assertive">
          {expired ? (
            <Alert tone="danger" title="Votre session a expiré">Reconnectez-vous : votre panier et vos informations sont conservés. <Link className="font-semibold underline" href="/connexion?next=/commande">Se reconnecter</Link></Alert>
          ) : conflict ? (
            <Alert tone="danger" title="La commande n'a pas été créée">{err.message}. <Link className="font-semibold underline" href="/panier">Revoir le panier</Link></Alert>
          ) : err ? (
            <Alert tone="danger" title="La commande n'a pas été créée">{err instanceof ApiError ? err.message : "Connexion interrompue. Rien n'a été débité : vous pouvez réessayer sans risque de doublon."}</Alert>
          ) : null}
        </div>
        <Card className="space-y-4">
          <h2 className="font-display text-step-1 font-bold">Destinataire</h2>
          <TextField label="Nom complet" autoComplete="name" error={errors.fullName?.message} {...register("fullName")} />
          <TextField label="Téléphone" type="tel" inputMode="tel" autoComplete="tel" placeholder="77 123 45 67" hint="Le livreur vous appellera à ce numéro." error={errors.phone?.message} {...register("phone")} />
        </Card>
        <Card className="space-y-4">
          <h2 className="font-display text-step-1 font-bold">Adresse de livraison</h2>
          <TextField label="Ville" autoComplete="address-level2" error={errors.city?.message} {...register("city")} />
          <TextField label="Adresse (quartier, rue, repère)" autoComplete="street-address" placeholder="Sicap Liberté 6, villa 12, près de la pharmacie" error={errors.line?.message} {...register("line")} />
          <TextArea label="Indications pour le livreur (facultatif)" rows={2} placeholder="Étage, couleur du portail, personne à appeler…" error={errors.notes?.message} {...register("notes")} />
        </Card>
        <Card className="space-y-3">
          <h2 className="font-display text-step-1 font-bold">Paiement</h2>
          {cfg.data!.testMode ? (
            <Alert tone="warning" title="Paiement de test">Après avoir passé commande, vous simulerez la réponse du prestataire. Aucun argent réel n'est débité.</Alert>
          ) : paymentsOk ? (
            <>
              <ul className="text-sm">{cfg.data!.paymentMethods.map((m) => <li key={m.id} className="font-semibold">{m.label}</li>)}</ul>
              <p className="text-sm text-ink-soft">Votre commande n'est traitée par le vendeur qu'une fois le paiement confirmé. Le paiement à la livraison n'est pas proposé.</p>
            </>
          ) : (
            <Alert tone="danger" title="Paiement indisponible">Le paiement en ligne n'est pas encore ouvert : vous ne pouvez pas commander pour le moment. Le paiement à la livraison n'est pas proposé.</Alert>
          )}
        </Card>
        <Button type="submit" size="lg" loading={place.isPending} disabled={!paymentsOk || !qt.valid} className="w-full sm:w-auto">
          Confirmer la commande · {fmt(qt.totalMinor, qt.currency)}
        </Button>
        {!qt.valid && <Alert tone="warning">Un article n'est plus disponible. <Link className="font-semibold underline" href="/panier">Corriger le panier</Link></Alert>}
      </form>
      <aside aria-label="Récapitulatif" className="lg:sticky lg:top-32 lg:self-start">
        <Card className="space-y-3 text-sm">
          <h2 className="font-display text-step-1 font-bold">Votre commande</h2>
          <ul className="space-y-2">{qt.lines.map((l) => <li key={l.id} className="flex justify-between gap-3"><span>{l.quantity} × {l.title}</span><Price amount={l.lineMinor} currency={l.currency} size="sm" /></li>)}</ul>
          <div className="flex justify-between border-t border-line pt-3"><span className="text-ink-soft">Livraison</span><span className="font-semibold">{fmt(qt.deliveryMinor, qt.currency)}</span></div>
          <div className="flex items-baseline justify-between"><span className="font-semibold">Total</span><span className="font-display text-step-1 font-bold">{fmt(qt.totalMinor, qt.currency)}</span></div>
          <Link href="/panier" className="block text-center font-semibold text-ocean-700">Modifier le panier</Link>
        </Card>
      </aside>
    </div>
  );
}

const fmt = (n: number, cur: string) => `${new Intl.NumberFormat("fr-FR").format(n).replace(/[  ]/g, " ")} ${cur === "XOF" ? "FCFA" : cur}`;
