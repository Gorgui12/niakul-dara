"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError, type Client, type User } from "@nakul/api-client";
import { Alert, Button, TextField } from "./components.js";

const Ctx = createContext<Client | null>(null);
export function ApiProvider({ client, children }: { client: Client; children: ReactNode }) {
  return <Ctx.Provider value={client}>{children}</Ctx.Provider>;
}
export function useApi(): Client {
  const c = useContext(Ctx);
  if (!c) throw new Error("ApiProvider manquant");
  return c;
}

/** Utilisateur connecté (null si anonyme). L'identité vient du cookie de session, jamais du stockage local. */
export function useMe() {
  const api = useApi();
  return useQuery<User | null>({
    queryKey: ["me"],
    queryFn: async () => {
      try { return (await api.me()).user; } catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; }
    },
    staleTime: 30_000,
    retry: false,
  });
}

export function useLogout() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api.logout(), onSuccess: () => { qc.clear(); void qc.invalidateQueries({ queryKey: ["me"] }); } });
}

const loginSchema = z.object({ email: z.string().email("Adresse e-mail invalide"), password: z.string().min(1, "Mot de passe requis") });
type LoginValues = z.infer<typeof loginSchema>;

export function LoginForm({ onSuccess, allowedRoles }: { onSuccess?: (u: User) => void; allowedRoles?: Array<User["role"]> }) {
  const api = useApi();
  const qc = useQueryClient();
  const { register, handleSubmit, formState: { errors } } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  const m = useMutation({
    mutationFn: async (v: LoginValues) => {
      const { user } = await api.login(v.email, v.password);
      if (allowedRoles && !allowedRoles.includes(user.role)) {
        await api.logout();
        throw new ApiError(403, "WRONG_APP", "Ce compte n'a pas accès à cet espace.");
      }
      return user;
    },
    // On renseigne le cache AVANT de naviguer : sinon la page protégée lit « anonyme » et renvoie à la connexion.
    onSuccess: (u) => { qc.setQueryData(["me"], u); onSuccess?.(u); },
  });
  return (
    <form onSubmit={handleSubmit((v) => m.mutate(v))} className="space-y-4" noValidate>
      {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Connexion impossible."}</Alert>}
      <TextField label="Adresse e-mail" type="email" autoComplete="email" error={errors.email?.message} {...register("email")} />
      <TextField label="Mot de passe" type="password" autoComplete="current-password" error={errors.password?.message} {...register("password")} />
      <Button type="submit" loading={m.isPending} className="w-full">Se connecter</Button>
    </form>
  );
}
