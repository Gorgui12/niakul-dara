import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError } from "@nakul/api-client";
import type { SellerProfile } from "@nakul/api-client";
import { Alert, Badge, Button, Card, TextArea, TextField, useApi } from "@nakul/ui";
import { Confirmed, Page, QueryBoundary } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";

const schema = z.object({
  city: z.string().trim().min(1, "Ville requise").max(80),
  phone: z.string().trim().max(30).refine((v) => v === "" || /^(\+|00)?[0-9][0-9\s.\-()]{6,28}$/.test(v), "Numéro invalide (ex. 77 123 45 67)"),
  description: z.string().trim().max(1000, "1000 caractères maximum"),
  address: z.string().trim().max(300),
  pickupNote: z.string().trim().max(300),
});
type V = z.infer<typeof schema>;

const STATUS = {
  PENDING: "Votre boutique est en cours d'examen par l'équipe ÑAKUL DARA. La validation est une décision de l'équipe : cocher des étapes ne l'accélère pas, mais un profil complet aide.",
  APPROVED: "Votre boutique est validée : vous pouvez publier des produits et recevoir des commandes.",
  SUSPENDED: "Votre boutique est suspendue. Contactez le support ÑAKUL DARA.",
  REJECTED: "Votre inscription a été refusée. Contactez le support ÑAKUL DARA.",
} as const;

function ProfileForm({ data }: { data: SellerProfile }) {
  const api = useApi();
  const qc = useQueryClient();
  const s = data.store;
  const [done, setDone] = useState(false);
  const { register, handleSubmit, reset, formState: { errors, isDirty } } = useForm<V>({ resolver: zodResolver(schema), defaultValues: { city: s.city, phone: s.phone, description: s.description, address: s.address, pickupNote: s.pickupNote } });
  const m = useMutation({ mutationFn: (v: V) => api.seller.updateStore(v), onSuccess: (_r, v) => { reset(v); setDone(true); void qc.invalidateQueries({ queryKey: ["seller"] }); } });
  const pct = Math.round((data.onboarding.done / data.onboarding.total) * 100);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => { setDone(false); m.mutate(v); })} aria-label="Profil de la boutique">
        {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Enregistrement impossible"}</Alert>}
        {done && !isDirty && <Confirmed>Profil enregistré par le serveur.</Confirmed>}
        <Card className="space-y-4">
          <div><p className="text-sm font-medium text-slate-700">Nom de la boutique</p><p className="font-semibold">{s.name}</p><p className="text-xs text-ink-mute">Pour changer le nom, contactez le support (il apparaît publiquement et dans votre adresse web).</p></div>
          <TextField label="Ville" error={errors.city?.message} {...register("city")} />
          <TextField label="Téléphone de contact" type="tel" inputMode="tel" hint="Utilisé par l'équipe ÑAKUL DARA ; non affiché aux clients." error={errors.phone?.message} {...register("phone")} />
          <TextArea label="Présentation de la boutique" hint="20 caractères minimum. Parlez de votre savoir-faire, de vos produits, de vos délais." error={errors.description?.message} {...register("description")} />
          <TextField label="Adresse de retrait des colis" hint="Quartier, repère, ville : où le transporteur vient collecter." error={errors.address?.message} {...register("address")} />
          <TextField label="Instructions de remise (facultatif)" hint="Horaires, personne à contacter, étage…" error={errors.pickupNote?.message} {...register("pickupNote")} />
        </Card>
        <Button type="submit" loading={m.isPending}><Deco icon={ICONS.Save} size={16} />Enregistrer le profil</Button>
        <p className="text-xs text-ink-mute">Pièces justificatives (registre de commerce, identité) et coordonnées de versement : pas encore gérées par l'application — voir « À venir ». Ne nous les envoyez pas par ce formulaire.</p>
      </form>
      <aside className="space-y-4">
        <Card className="space-y-3">
          <div className="flex items-center justify-between"><div className="flex items-center gap-2"><Deco icon={ICONS.ListChecks} size={19} className="text-brand-600" /><h2 className="text-lg font-semibold">Votre parcours</h2></div><Badge tone={s.status === "APPROVED" ? "success" : s.status === "PENDING" ? "warning" : "danger"}>{s.status === "APPROVED" ? "Active" : s.status === "PENDING" ? "En attente" : "Suspendue"}</Badge></div>
          <div className="h-2 rounded-full bg-mist-deep" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progression"><div className="h-2 rounded-full bg-brand-600" style={{ width: `${pct}%` }} /></div>
          <p className="text-sm text-ink-soft">{data.onboarding.done} étape{data.onboarding.done > 1 ? "s" : ""} sur {data.onboarding.total}</p>
          <ul className="space-y-2">
            {data.onboarding.steps.map((st) => (
              <li key={st.id} className="text-sm"><span className="font-medium">{st.done ? "✓ Fait" : "○ À faire"} — {st.label}</span><br /><span className="text-xs text-ink-mute">{st.hint}</span></li>
            ))}
          </ul>
          <p className="rounded-lg bg-mist p-3 text-xs text-ink-soft">{STATUS[s.status]}{s.reviewNote ? ` Message de l'équipe : ${s.reviewNote}` : ""}</p>
        </Card>
      </aside>
    </div>
  );
}

export function Profile() {
  const api = useApi();
  const q = useQuery({ queryKey: ["seller", "me"], queryFn: () => api.seller.me(), retry: false });
  return <Page title="Profil boutique"><QueryBoundary q={q} title="Profil boutique">{(d) => <ProfileForm data={d} />}</QueryBoundary></Page>;
}
