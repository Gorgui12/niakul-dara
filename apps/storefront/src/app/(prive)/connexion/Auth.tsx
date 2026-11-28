"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError } from "@nakul/api-client";
import { useApi } from "@nakul/ui";
import { Alert, Button, Card, TextField } from "@/ui";

/** Redirection après connexion : uniquement un chemin interne (jamais d'URL externe : pas de redirection ouverte). */
const safeNext = (n: string | null) => (n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/");

const loginSchema = z.object({ email: z.string().email("Adresse e-mail invalide"), password: z.string().min(1, "Saisissez votre mot de passe") });
type LoginValues = z.infer<typeof loginSchema>;

function Shell({ title, intro, children, foot }: { title: string; intro?: string | undefined; children: React.ReactNode; foot: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md">
      <h1 className="font-display text-step-2 font-bold">{title}</h1>
      {intro && <p className="mb-5 mt-1 text-ink-soft">{intro}</p>}
      <Card className="mt-5">{children}</Card>
      <p className="mt-4 text-center text-sm text-ink-soft">{foot}</p>
    </div>
  );
}

export function LoginPage() {
  const router = useRouter();
  const api = useApi();
  const qc = useQueryClient();
  const next = useSearchParams().get("next");
  const { register, handleSubmit, formState: { errors } } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  const m = useMutation({
    mutationFn: async (v: LoginValues) => (await api.login(v.email, v.password)).user,
    // On renseigne le cache AVANT de naviguer : sinon la page protégée lit « anonyme » et renvoie à la connexion.
    onSuccess: (u) => { qc.setQueryData(["me"], u); router.replace(safeNext(next)); },
  });
  return (
    <Shell title="Connexion" intro={next?.startsWith("/commande") ? "Connectez-vous pour finaliser votre commande. Votre panier est conservé." : undefined} foot={<>Pas encore de compte ? <Link className="font-semibold text-ocean-700" href={next ? `/inscription?next=${encodeURIComponent(next)}` : "/inscription"}>Créer un compte</Link></>}>
      <form onSubmit={handleSubmit((v) => m.mutate(v))} className="space-y-4" noValidate>
        {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Connexion impossible. Vérifiez votre réseau puis réessayez."}</Alert>}
        <TextField label="Adresse e-mail" type="email" autoComplete="email" error={errors.email?.message} {...register("email")} />
        <TextField label="Mot de passe" type="password" autoComplete="current-password" error={errors.password?.message} {...register("password")} />
        <Button type="submit" size="lg" loading={m.isPending} className="w-full">Se connecter</Button>
      </form>
    </Shell>
  );
}

const schema = z.object({
  name: z.string().trim().min(1, "Indiquez votre nom").max(100),
  email: z.string().email("Adresse e-mail invalide"),
  password: z.string().min(8, "8 caractères minimum"),
});
type Values = z.infer<typeof schema>;

export function RegisterPage() {
  const api = useApi();
  const router = useRouter();
  const qc = useQueryClient();
  const next = useSearchParams().get("next");
  const { register, handleSubmit, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema) });
  const m = useMutation({
    mutationFn: (v: Values) => api.register({ ...v, role: "BUYER" }),
    onSuccess: ({ user }) => { qc.setQueryData(["me"], user); router.replace(safeNext(next)); },
  });
  return (
    <Shell title="Créer un compte acheteur" intro="Un compte vous permet de commander et de suivre vos colis." foot={<>Déjà inscrit ? <Link className="font-semibold text-ocean-700" href="/connexion">Se connecter</Link></>}>
      <form onSubmit={handleSubmit((v) => m.mutate(v))} className="space-y-4" noValidate>
        {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Inscription impossible. Réessayez."}</Alert>}
        <TextField label="Nom complet" autoComplete="name" error={errors.name?.message} {...register("name")} />
        <TextField label="Adresse e-mail" type="email" autoComplete="email" error={errors.email?.message} {...register("email")} />
        <TextField label="Mot de passe" type="password" autoComplete="new-password" hint="8 caractères minimum" error={errors.password?.message} {...register("password")} />
        <Button type="submit" size="lg" loading={m.isPending} className="w-full">Créer mon compte</Button>
      </form>
    </Shell>
  );
}
