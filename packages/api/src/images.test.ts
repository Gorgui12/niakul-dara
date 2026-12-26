import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { decodeDataImage, deleteProductImage, extractCloudinaryPublicId, uploadProductImage } from "./images.js";
import type { CloudinaryConfig } from "./images-config.js";

const cfg: CloudinaryConfig = { cloudName: "nakul-demo", apiKey: "1234", apiSecret: "secret", folder: "nakul/products" };
const dataUrl = (mime: string, buf: Buffer) => `data:${mime};base64,${buf.toString("base64")}`;

function png(width = 2, height = 2): Buffer {
  const buf = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function webp(width = 3, height = 4): Buffer {
  const buf = Buffer.alloc(25);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(17, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8L", 12, "ascii");
  buf.writeUInt32LE(5, 16);
  buf[20] = 0x2f;
  buf.writeUInt32LE((width - 1) | ((height - 1) << 14), 21);
  return buf;
}

function jpeg(width = 5, height = 6): Buffer {
  const app0 = Buffer.alloc(18);
  app0.writeUInt16BE(0xffe0, 0);
  app0.writeUInt16BE(16, 2);
  app0.write("JFIF\0", 4, "ascii");
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

describe("decodeDataImage", () => {
  it("accepte un data URL png, webp ou jpeg valide", () => {
    for (const [mime, buf] of [["image/png", png()], ["image/webp", webp()], ["image/jpeg", jpeg()]] as const) {
      const r = decodeDataImage(dataUrl(mime, buf));
      expect("error" in r).toBe(false);
      if (!("error" in r)) {
        expect(r.mime).toBe(mime);
        expect(r.buffer.equals(buf)).toBe(true);
      }
    }
  });

  it("accepte l'alias image/jpg pour un jpeg", () => {
    expect("error" in decodeDataImage(dataUrl("image/jpg", jpeg()))).toBe(false);
  });

  it("rejette les data URLs invalides, le base64 corrompu et les espaces", () => {
    expect("error" in decodeDataImage("not-an-image")).toBe(true);
    expect("error" in decodeDataImage(`data:image/png;base64,${png().toString("base64")} `)).toBe(false);
    const b64 = png().toString("base64");
    expect("error" in decodeDataImage(`data:image/png;base64,${b64.slice(0, 4)}!${b64.slice(5)}`)).toBe(true);
    const padded = Buffer.concat([png(), Buffer.alloc(1)]).toString("base64");
    expect("error" in decodeDataImage(`data:image/png;base64,${padded.slice(0, -2)}B==`)).toBe(true);
    expect("error" in decodeDataImage(`data:image/png;base64,${"A".repeat(4)}`)).toBe(true);
  });

  it("rejette un MIME déclaré incohérent avec le contenu", () => {
    expect("error" in decodeDataImage(dataUrl("image/jpeg", png()))).toBe(true);
    expect("error" in decodeDataImage(dataUrl("image/gif", png()))).toBe(true);
  });

  it("rejette un en-tête tronqué ou corrompu", () => {
    expect("error" in decodeDataImage(dataUrl("image/png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])))).toBe(true);
    const bad = webp();
    bad[20] = 0x00;
    expect("error" in decodeDataImage(dataUrl("image/webp", bad))).toBe(true);
  });

  it("rejette les images trop volumineuses ou hors limites de dimensions", () => {
    expect(decodeDataImage(dataUrl("image/png", png(10001, 1)))).toMatchObject({ error: expect.stringContaining("Dimensions") });
    expect(decodeDataImage(dataUrl("image/png", png(10000, 4001)))).toMatchObject({ error: expect.stringContaining("Dimensions") });
    expect(decodeDataImage(dataUrl("image/png", png(0, 1)))).toMatchObject({ error: expect.stringContaining("Dimensions") });
    const tooBig = Buffer.concat([png(), Buffer.alloc(5 * 1024 * 1024)]);
    expect(decodeDataImage(dataUrl("image/png", tooBig))).toMatchObject({ error: expect.stringContaining("5 Mo") });
  });
});

describe("extractCloudinaryPublicId", () => {
  it("extrait le public_id d'une URL canonique du tenant (avec ou sans version)", () => {
    expect(extractCloudinaryPublicId(cfg, "https://res.cloudinary.com/nakul-demo/image/upload/v1700000000/nakul/products/p1/abc.jpg")).toBe("nakul/products/p1/abc");
    expect(extractCloudinaryPublicId(cfg, "https://res.cloudinary.com/nakul-demo/image/upload/f_auto,q_auto/nakul/products/p1/abc.webp")).toBe("nakul/products/p1/abc");
  });

  it("refuse tout autre cloud, hôte, schéma, port ou identifiant", () => {
    expect(extractCloudinaryPublicId(cfg, "https://res.cloudinary.com/autre/image/upload/nakul/products/p1/abc.jpg")).toBeNull();
    expect(extractCloudinaryPublicId(cfg, "http://res.cloudinary.com/nakul-demo/image/upload/nakul/products/p1/abc.jpg")).toBeNull();
    expect(extractCloudinaryPublicId(cfg, "https://evil.example/nakul-demo/image/upload/abc.jpg")).toBeNull();
    expect(extractCloudinaryPublicId(cfg, "https://u:p@res.cloudinary.com/nakul-demo/image/upload/abc.jpg")).toBeNull();
    expect(extractCloudinaryPublicId(cfg, "https://res.cloudinary.com:443/nakul-demo/image/upload/abc.jpg")).toBeNull();
    expect(extractCloudinaryPublicId(cfg, "https://res.cloudinary.com/nakul-demo/image/upload/abc.jpg?x=1")).toBe("abc");
    expect(extractCloudinaryPublicId(cfg, "https://res.cloudinary.com/nakul-demo/video/upload/abc.mp4")).toBeNull();
  });
});

describe("uploadProductImage", () => {
  it("signe le téléversement et vérifie l'hôte de la réponse", async () => {
    const fetchMock = vi.fn(async (url: string, init: { method: string; body: FormData }) => {
      expect(url).toBe("https://api.cloudinary.com/v1_1/nakul-demo/image/upload");
      expect(init.method).toBe("POST");
      const form = init.body;
      expect(form.get("api_key")).toBe("1234");
      expect(form.get("folder")).toBe("nakul/products/p1");
      const publicId = String(form.get("public_id"));
      const timestamp = String(form.get("timestamp"));
      expect(form.get("signature")).toBe(createHash("sha1").update(`folder=nakul/products/p1&public_id=${publicId}&timestamp=${timestamp}secret`).digest("hex"));
      return new Response(JSON.stringify({ secure_url: `https://res.cloudinary.com/nakul-demo/image/upload/v1/nakul/products/p1/${publicId}.png` }), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const r = await uploadProductImage(cfg, "p1", { buffer: png(), mime: "image/png" });
      expect("error" in r).toBe(false);
      if (!("error" in r)) expect(r.url).toContain("https://res.cloudinary.com/nakul-demo/image/upload/");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuse une réponse pointant vers un autre cloud", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ secure_url: "https://res.cloudinary.com/autre/image/upload/abc.jpg" }), { status: 200, headers: { "content-type": "application/json" } })));
    try {
      expect(await uploadProductImage(cfg, "p1", { buffer: png(), mime: "image/png" })).toEqual({ error: "Réponse de stockage invalide" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("signale une erreur réseau", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    try {
      expect(await uploadProductImage(cfg, "p1", { buffer: png(), mime: "image/png" })).toEqual({ error: "Téléversement impossible (réseau)" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("deleteProductImage", () => {
  it("signe la destruction du public_id du tenant", async () => {
    const url = "https://res.cloudinary.com/nakul-demo/image/upload/v1/nakul/products/p1/abc.jpg";
    const fetchMock = vi.fn(async (endpoint: string, init: { method: string; body: FormData }) => {
      expect(endpoint).toBe("https://api.cloudinary.com/v1_1/nakul-demo/image/destroy");
      expect(init.method).toBe("POST");
      const form = init.body;
      expect(form.get("public_id")).toBe("nakul/products/p1/abc");
      const timestamp = String(form.get("timestamp"));
      expect(form.get("signature")).toBe(createHash("sha1").update(`public_id=nakul/products/p1/abc&timestamp=${timestamp}secret`).digest("hex"));
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(await deleteProductImage(cfg, url)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ne tente rien pour une URL étrangère et tolère une panne réseau", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(await deleteProductImage(cfg, "https://res.cloudinary.com/autre/image/upload/abc.jpg")).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
      expect(await deleteProductImage(cfg, "https://res.cloudinary.com/nakul-demo/image/upload/abc.jpg")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
