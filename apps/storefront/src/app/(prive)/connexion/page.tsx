import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginPage } from "./Auth";

export const metadata: Metadata = { title: "Connexion" };
export default function Page() { return <Suspense><LoginPage /></Suspense>; }
