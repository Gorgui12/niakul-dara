import type { Metadata } from "next";
import { OrdersPage } from "./Orders";

export const metadata: Metadata = { title: "Mes commandes" };
export default function Page() { return <OrdersPage />; }
