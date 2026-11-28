import type { Metadata } from "next";
import { Checkout } from "./Checkout";

export const metadata: Metadata = { title: "Livraison et paiement" };
export default function Page() { return <Checkout />; }
