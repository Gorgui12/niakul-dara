import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Product } from "@nakul/api-client";
import { PALETTES, contrastRatio, monogram, summarizeCatalog } from "@/lib/market-palette";

vi.mock("next/link", () => ({
  default: ({ href, children, className, ...rest }: { href: string; children: ReactNode; className?: string }) => <a href={href} className={className} {...rest}>{children}</a>,
}));
vi.mock("./FavoriteButton", () => ({
  FavoriteButton: ({ title }: { title: string }) => <button type="button" aria-label={`Ajouter ${title} aux favoris`}>♥</button>,
}));
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

import { Marquee } from "./Marquee";
import { ProductCard } from "./ProductCard";
import { CategoryArt } from "./MarketArt";

const product: Product = {
  id: "p1",
  slug: "smartphone-128-go",
  title: "Smartphone 128 Go",
  description: "Téléphone de démonstration",
  category: "Smartphones",
  categorySlug: "smartphones",
  categoryPath: [],
  categoryIcon: "device",
  brand: "Sahel Mobile",
  attributes: [
    { key: "storage", label: "Stockage", value: "128 Go" },
    { key: "ram", label: "Mémoire vive", value: "6 Go" },
  ],
  experiences: [],
  priceMinor: 135000,
  currency: "XOF",
  dimensionsMm: null,
  available: 2,
  updatedAt: 1,
  images: [],
  store: { id: "st4", slug: "plateau-connect-demo", name: "Plateau Connect (démo)", city: "Dakar" },
};

describe("palette Teranga : contraste des paires couleurs", () => {
  it("garantit un ratio AA (≥ 4,5) pour toutes les puces pleines et pastels", () => {
    for (const p of Object.values(PALETTES)) {
      expect(contrastRatio(p.solidFgHex, p.solidBgHex), `${p.key} puce pleine`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.softFgHex, p.softBgHex), `${p.key} puce pastel`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.deepHex, "#ffffff"), `${p.key} texte profond sur blanc`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("calcule monogramme et résumé factuel du catalogue sans inventer de valeur", () => {
    expect(monogram("Maison Teranga (démo)")).toBe("MT");
    expect(monogram("Atelier Baobab (démo)")).toBe("AB");
    expect(monogram("")).toBe("ND");
    const s = summarizeCatalog([product, { ...product, id: "p2", priceMinor: 2500, brand: "Teranga Tech", store: { ...product.store, city: "Thiès" } }], [{ city: "Dakar" }]);
    expect(s.brands).toEqual(["Sahel Mobile", "Teranga Tech"]);
    expect(s.cities).toEqual(["Dakar", "Thiès"]);
    expect(s.minPrice).toBe(2500);
    expect(summarizeCatalog([])).toEqual({ brands: [], cities: [], minPrice: null });
  });
});

describe("Marquee (bandes défilantes)", () => {
  it("duplique avec aria-hidden, garde un seul jeu non interactif et permet la pause / reprise", () => {
    const { container } = render(
      <Marquee label="Bande de test" durationSec={30}>
        <span>Téléphones</span>
        <span>Wax et boubous</span>
      </Marquee>,
    );
    const groups = container.querySelectorAll(".marquee-group");
    expect(groups).toHaveLength(2);
    expect(groups[1]!.getAttribute("aria-hidden")).toBe("true");
    expect(groups[1]!.textContent).toBe(groups[0]!.textContent);
    expect(container.querySelectorAll(".marquee-group a, .marquee-group button")).toHaveLength(0);

    const btn = screen.getByRole("button", { name: "Mettre en pause : Bande de test" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(btn);
    expect(screen.getByRole("button", { name: "Relancer le défilement : Bande de test" }).getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".marquee-shell")!.getAttribute("data-paused")).toBe("true");
  });
});

describe("ProductCard", () => {
  it("garde un seul div frère après h3 contenant le prix (contrat du tri par prix) et le lien produit unique", () => {
    const { container } = render(<ProductCard p={product} />);
    const after = container.querySelectorAll("article h3 ~ div");
    expect(after).toHaveLength(1);
    expect(after[0]!.textContent?.replace(/\s+/g, " ")).toContain("135 000");
    expect(after[0]!.textContent).toContain("FCFA");
    expect(after[0]!.textContent).toContain("Plus que 2 en stock");
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute("href")).toBe("/produits/smartphone-128-go");
    expect(screen.getByText("128 Go")).toBeTruthy();
  });
});

describe("CategoryArt", () => {
  it("reste purement décoratif (aucun rôle image ajouté) pour chaque famille", () => {
    const { container } = render(
      <>
        {["device", "laptop", "shirt", "bag", "sparkle", "home", "plug", "ball", "gamepad", "book", "baby", "basket", "box"].map((ic) => (
          <CategoryArt key={ic} icon={ic} seed={ic} />
        ))}
      </>,
    );
    expect(container.querySelectorAll("svg")).toHaveLength(13);
    expect(screen.queryByRole("img")).toBeNull();
    for (const svg of container.querySelectorAll("svg")) expect(svg.getAttribute("aria-hidden")).toBe("true");
  });
});
