import type { Metadata } from "next";
import { OrderPage } from "../Orders";

export const metadata: Metadata = { title: "Ma commande" };
export default function Page() { return <OrderPage />; }
