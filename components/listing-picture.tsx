"use client";

import { useState } from "react";
import { EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { useListingPictures } from "@/lib/listing-pictures-context";

/**
 * A listing's first provider picture, loaded from the provider's own site
 * with no referrer. Renders nothing when there is none, or when it fails to
 * load. While pictures are admin-only it carries an "Admins only" tag.
 */
export function ListingPicture({ campId, variant, className }: {
  campId: string;
  variant: "hero" | "card";
  className?: string;
}) {
  const { pictures, preview } = useListingPictures(campId);
  const [failed, setFailed] = useState<string | null>(null);
  const picture = pictures.find((p) => p.url !== failed);
  if (!picture) return null;
  return (
    <div className={cn("relative overflow-hidden bg-cream-200 dark:bg-bark-600",
      variant === "hero" ? "aspect-[16/9] sm:aspect-[21/9] rounded-none sm:rounded-3xl" : "aspect-[2/1]", className)}>
      {/* The provider's file, never copied. No referrer is sent with the request. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={picture.url}
        alt={picture.alt ?? ""}
        loading={variant === "hero" ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(picture.url)}
        className={cn("h-full w-full object-cover", variant === "card" && "camp-card-image transition-transform duration-300")}
      />
      {preview && (
        <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-bark-700/85 px-2 py-0.5 text-[11px] font-semibold text-cream-100">
          <EyeOff aria-hidden className="h-3 w-3" />
          Admins only
        </span>
      )}
    </div>
  );
}
