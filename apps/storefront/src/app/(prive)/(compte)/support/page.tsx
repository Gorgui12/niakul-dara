import type { Metadata } from "next";
import { SupportHome } from "./Support";

export const metadata: Metadata = { title: "Mes dossiers de support", robots: { index: false, follow: false } };
export default function Page() { return <SupportHome />; }
