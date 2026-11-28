import type { Metadata } from "next";
import { AccountPage } from "./Account";

export const metadata: Metadata = { title: "Mon compte" };
export default function Page() { return <AccountPage />; }
