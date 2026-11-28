import type { Metadata } from "next";
import { ContentPage } from "@/components/ContentPage";
import { CONTACT } from "@/lib/site";

export const metadata: Metadata = {
  title: "Contact",
  description: "Comment contacter l'équipe ÑAKUL DARA pour une question sur une commande ou sur la plateforme.",
  alternates: { canonical: "/contact" },
};

export default function Contact() {
  const any = CONTACT.email || CONTACT.phone;
  return (
    <ContentPage title="Contact" path="/contact">
      {any ? (
        <ul>
          {CONTACT.email && <li>E-mail : <a className="text-ocean-700 underline" href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a></li>}
          {CONTACT.phone && <li>Téléphone : <a className="text-ocean-700 underline" href={`tel:${CONTACT.phone.replace(/\s+/g, "")}`}>{CONTACT.phone}</a></li>}
        </ul>
      ) : (
        <p>Les coordonnées du service client seront publiées ici à l'ouverture. En attendant, pour un problème sur une commande, utilisez « Signaler un problème » depuis « Mes commandes » : votre demande est transmise à notre équipe.</p>
      )}
    </ContentPage>
  );
}
