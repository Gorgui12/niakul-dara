import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError } from "@nakul/api-client";
import { Alert, Button, Card, LoginForm, TextField, useApi, useMe } from "@nakul/ui";

const schema = z.object({
  name: z.string().trim().min(1, "Nom requis"), storeName: z.string().trim().min(1, "Nom de boutique requis"), city: z.string().trim().min(1, "Ville requise"),
  email: z.string().email("Adresse e-mail invalide"), password: z.string().min(8, "8 caractères minimum"),
});
type V = z.infer<typeof schema>;

function Register() {
  const api = useApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  const { register, handleSubmit, formState: { errors } } = useForm<V>({ resolver: zodResolver(schema), defaultValues: { city: "Dakar" } });
  const m = useMutation({ mutationFn: (v: V) => api.register({ ...v, role: "SELLER" }), onSuccess: ({ user }) => { qc.setQueryData(["me"], user); nav("/"); } });
  return (
    <form onSubmit={handleSubmit((v) => m.mutate(v))} className="space-y-4" noValidate>
      {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Inscription impossible."}</Alert>}
      <TextField label="Votre nom" error={errors.name?.message} {...register("name")} />
      <TextField label="Nom de la boutique" error={errors.storeName?.message} {...register("storeName")} />
      <TextField label="Ville" error={errors.city?.message} {...register("city")} />
      <TextField label="Adresse e-mail" type="email" autoComplete="email" error={errors.email?.message} {...register("email")} />
      <TextField label="Mot de passe" type="password" autoComplete="new-password" error={errors.password?.message} {...register("password")} />
      <p className="text-xs text-slate-500">Votre boutique sera examinée par notre équipe avant de pouvoir vendre.</p>
      <Button type="submit" loading={m.isPending} className="w-full">Demander l'ouverture de ma boutique</Button>
    </form>
  );
}

export function Auth() {
  const me = useMe();
  const nav = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  if (me.data?.role === "SELLER") return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-1 text-2xl font-bold text-brand-700">ÑAKUL DARA</h1>
      <p className="mb-6 text-slate-500">Espace vendeur</p>
      <Card>{mode === "login" ? <LoginForm allowedRoles={["SELLER"]} onSuccess={() => nav("/")} /> : <Register />}</Card>
      <button className="mt-4 w-full text-center text-sm font-semibold text-brand-700" onClick={() => setMode(mode === "login" ? "register" : "login")}>
        {mode === "login" ? "Pas encore vendeur ? Ouvrir une boutique" : "J'ai déjà un compte"}
      </button>
    </div>
  );
}
