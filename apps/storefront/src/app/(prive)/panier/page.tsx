import type { Metadata } from "next";
import { CartPage } from "./Cart";

export const metadata: Metadata = { title: "Panier" };
export default function Page() { return <CartPage />; }
