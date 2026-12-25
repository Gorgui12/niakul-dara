export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

export function cloudinaryConfigFromEnv(env: Record<string, string | undefined>): CloudinaryConfig | null {
  const cloudName = (env["CLOUDINARY_CLOUD_NAME"] ?? "").trim();
  const apiKey = (env["CLOUDINARY_API_KEY"] ?? "").trim();
  const apiSecret = (env["CLOUDINARY_API_SECRET"] ?? "").trim();
  const folder = (env["CLOUDINARY_FOLDER"] ?? "nakul/products").trim() || "nakul/products";
  if (!cloudName && !apiKey && !apiSecret) return null;
  if (!cloudName || !apiKey || !apiSecret) throw new Error("Configuration invalide : CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY et CLOUDINARY_API_SECRET doivent être définis ensemble");
  return { cloudName, apiKey, apiSecret, folder };
}
