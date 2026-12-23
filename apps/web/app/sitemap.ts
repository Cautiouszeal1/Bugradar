import type { MetadataRoute } from "next";

const PUBLIC_PATHS = [
  "/",
  "/features",
  "/how-it-works",
  "/pricing",
  "/docs",
  "/security",
  "/contact",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return PUBLIC_PATHS.map((path) => ({ url: `${base}${path}`, changeFrequency: "monthly" }));
}
