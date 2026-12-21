"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

export function AdsenseLoader() {
  useEffect(() => {
    // The private preview never loads ads.
    if (process.env.NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV === "1") return;
    let active = true;
    // A slow account lookup can finish after navigation to a private page.
    const loadIfPublic = () => {
      if (active && (location.pathname === "/" || location.pathname.startsWith("/c/"))) inject();
    };
    const supabase = createClient();
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) {
        loadIfPublic();
        return;
      }
      fetch("/api/me")
        .then((r) => r.json())
        .then((d) => {
          if (!d.isPremium) loadIfPublic();
        })
        .catch(() => {});
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return null;
}

function inject() {
  if (document.getElementById("campfit-adsense-loader")) return; // already loaded
  const s = document.createElement("script");
  s.id = "campfit-adsense-loader";
  s.src =
    "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-8332505769102683";
  s.async = true;
  s.crossOrigin = "anonymous";
  document.head.appendChild(s);
}
