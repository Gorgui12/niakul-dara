import { describe, expect, it } from "vitest";
import { decodeDataImage } from "./images.js";

const png = Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString("base64");

describe("decodeDataImage", () => {
  it("accepte un data URL png", () => {
    const r = decodeDataImage(`data:image/png;base64,${png}`);
    expect("error" in r).toBe(false);
    if (!("error" in r)) expect(r.mime).toBe("image/png");
  });
  it("rejette un format invalide", () => {
    expect("error" in decodeDataImage("not-an-image")).toBe(true);
  });
});
