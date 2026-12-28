import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  default: ({ src, alt, onError }: { src: string; alt: string; onError?: () => void }) => <img src={src} alt={alt} onError={onError} />,
}));

import { cloudinaryDisplayUrl } from "@nakul/api-client";
import { ProductVisual } from "./media.js";
import { ProductGallery } from "../app/produits/[slug]/ProductGallery.js";

const first = "https://res.cloudinary.com/nakul-demo/image/upload/v1/nakul/products/p1/a.png";
const second = "https://res.cloudinary.com/nakul-demo/image/upload/v1/nakul/products/p1/b.png";

describe("ProductVisual", () => {
  it("annonce explicitement l'absence de photo quand aucune URL n'est fournie", () => {
    render(<ProductVisual title="Canapé 3 places" icon="home" imageUrl={null} />);
    expect(screen.getByRole("img", { name: "Photo à venir : Canapé 3 places" })).toBeTruthy();
    expect(screen.getByText("Photo à venir")).toBeTruthy();
  });

  it("utilise l'alt du vendeur, puis le titre par défaut", () => {
    const { container, rerender } = render(<ProductVisual title="Canapé 3 places" imageUrl={first} alt="Canapé tissu gris" />);
    expect(screen.getByRole("img", { name: "Canapé tissu gris" }).getAttribute("src")).toBe(cloudinaryDisplayUrl(first, 1200));
    rerender(<ProductVisual title="Canapé 3 places" imageUrl={first} alt="" />);
    expect(container.querySelector("img")!.getAttribute("alt")).toBe("");
  });

  it("sert les photos directement depuis Cloudinary sans proxy de optimisation", () => {
    render(<ProductVisual title="Canapé 3 places" imageUrl={first} width={160} sizes="80px" />);
    expect(screen.getByRole("img", { name: "Canapé 3 places" }).getAttribute("src")).toBe(cloudinaryDisplayUrl(first, 160));
  });

  it("revient au remplacement si le fichier distant ne charge pas ou l'hôte n'est pas autorisé", () => {
    const { rerender } = render(<ProductVisual title="Canapé 3 places" imageUrl={first} />);
    fireEvent.error(screen.getByRole("img", { name: "Canapé 3 places" }));
    expect(screen.getByRole("img", { name: "Photo à venir : Canapé 3 places" })).toBeTruthy();
    rerender(<ProductVisual title="Canapé 3 places" imageUrl="https://evil.example/a.png" />);
    expect(screen.getByRole("img", { name: "Photo à venir : Canapé 3 places" })).toBeTruthy();
  });
});

describe("ProductGallery", () => {
  it("affiche les miniatures et permute la photo principale avec le bon alt", () => {
    render(<ProductGallery title="Canapé 3 places" images={[{ url: first, alt: "Vue de face" }, { url: second, alt: "Vue de dos" }]} />);
    const thumbs = screen.getAllByRole("button", { name: /Voir la photo/ });
    expect(thumbs).toHaveLength(2);
    expect(thumbs[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: "Vue de face" }).getAttribute("src")).toBe(cloudinaryDisplayUrl(first, 1200));

    fireEvent.click(thumbs[1]!);
    expect(thumbs[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: "Vue de dos" }).getAttribute("src")).toBe(cloudinaryDisplayUrl(second, 1200));
  });

  it("ne rend pas de miniatures ni de fausse photo sans images", () => {
    render(<ProductGallery title="Canapé 3 places" images={[]} />);
    expect(screen.queryAllByRole("button", { name: /Voir la photo/ })).toHaveLength(0);
    expect(screen.getByRole("img", { name: "Photo à venir : Canapé 3 places" })).toBeTruthy();
  });
});
