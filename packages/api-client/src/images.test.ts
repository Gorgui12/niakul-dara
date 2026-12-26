import { describe, expect, it } from "vitest";
import { cloudinaryDisplayUrl, cloudinaryOgImageUrl, cloudinaryTransformedUrl } from "./images.js";

const url = "https://res.cloudinary.com/nakul-demo/image/upload/v1700000000/f_auto/nakul/products/p1/abc.png";

describe("cloudinaryTransformedUrl", () => {
  it("insère la transformation sans doublon, conserve dossier et version, efface query/hash", () => {
    expect(cloudinaryTransformedUrl(url, "c_fill,w_1200")).toBe("https://res.cloudinary.com/nakul-demo/image/upload/c_fill,w_1200/v1700000000/nakul/products/p1/abc.png");
    expect(cloudinaryTransformedUrl(`${url}?x=1#y`, "w_800")).toBe("https://res.cloudinary.com/nakul-demo/image/upload/w_800/v1700000000/nakul/products/p1/abc.png");
  });

  it("refuse une URL hors du domaine ou mal formée", () => {
    expect(cloudinaryTransformedUrl("https://evil.example/nakul-demo/image/upload/abc.png", "w_800")).toBeNull();
    expect(cloudinaryTransformedUrl("http://res.cloudinary.com/nakul-demo/image/upload/abc.png", "w_800")).toBeNull();
    expect(cloudinaryTransformedUrl("https://u:p@res.cloudinary.com/nakul-demo/image/upload/abc.png", "w_800")).toBeNull();
    expect(cloudinaryTransformedUrl("https://res.cloudinary.com:443/nakul-demo/image/upload/abc.png", "w_800")).toBeNull();
    expect(cloudinaryTransformedUrl("https://res.cloudinary.com/nakul-demo/video/upload/abc.mp4", "w_800")).toBeNull();
    expect(cloudinaryTransformedUrl("pas une url", "w_800")).toBeNull();
  });

  it("borne la largeur et produit une transformation OG 1200×630", () => {
    expect(cloudinaryDisplayUrl(url, 0)).toContain("/f_auto,q_auto,w_1/");
    expect(cloudinaryDisplayUrl(url, 99999)).toContain("/f_auto,q_auto,w_4000/");
    expect(cloudinaryOgImageUrl(url)).toContain("/c_fill,g_auto,w_1200,h_630,q_auto,f_jpg/");
  });
});
