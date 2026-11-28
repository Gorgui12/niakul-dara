import type { Metadata } from "next";
import { Suspense } from "react";
import { RegisterPage } from "../connexion/Auth";

export const metadata: Metadata = { title: "Créer un compte" };
export default function Page() { return <Suspense><RegisterPage /></Suspense>; }
