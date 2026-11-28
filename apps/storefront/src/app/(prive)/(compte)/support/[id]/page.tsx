import type { Metadata } from "next";
import { TicketView } from "./Ticket";

export const metadata: Metadata = { title: "Dossier de support", robots: { index: false, follow: false } };

export default function Page({ params }: { params: { id: string } }) {
  return <TicketView id={params.id} />;
}
