import { directory } from '@/lib/communities';
import { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/dashboard", "/provider/", "/plan", "/invite", "/auth/", "/api/"],
    },
    sitemap: directory.canonical('/sitemap.xml'),
  };
}
