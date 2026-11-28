import type { Metadata } from "next";
import { FavoritesPage } from "./Favorites";

export const metadata: Metadata = { title: "Mes favoris" };
export default function Page() { return <FavoritesPage />; }
