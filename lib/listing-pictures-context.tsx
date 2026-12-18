"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { listingPicturesForEveryone } from "@/lib/listing-pictures-audience";

export type ListingPicture = { url: string; alt: string | null };
type Pictures = { byCamp: Record<string, ListingPicture[]>; preview: boolean };

const Context = createContext<Pictures>({ byCamp: {}, preview: false });

/**
 * Loads provider pictures once for the pages under it. While pictures are for
 * admins only, nothing is asked for until someone is signed in, and the API
 * answers only admins (app/api/listing-pictures).
 */
export function ListingPicturesProvider({ children }: { children: React.ReactNode }) {
  const [pictures, setPictures] = useState<Pictures>({ byCamp: {}, preview: false });
  useEffect(() => {
    const everyone = listingPicturesForEveryone();
    const controller = new AbortController();
    const load = () => fetch("/api/listing-pictures", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (data?.pictures && !controller.signal.aborted) setPictures({ byCamp: data.pictures, preview: !data.everyone });
      })
      .catch(() => {});
    if (everyone) {
      load();
      return () => controller.abort();
    }
    // Supabase repeats the session on token refresh. Ask once per person.
    let loadedFor: string | null = null;
    const { data: { subscription } } = createClient().auth.onAuthStateChange((_, session) => {
      const user = session?.user.id ?? null;
      if (user === loadedFor) return;
      loadedFor = user;
      if (user) load();
      else setPictures({ byCamp: {}, preview: false });
    });
    return () => {
      controller.abort();
      subscription.unsubscribe();
    };
  }, []);
  return <Context.Provider value={pictures}>{children}</Context.Provider>;
}

export function useListingPictures(campId: string) {
  const { byCamp, preview } = useContext(Context);
  return { pictures: byCamp[campId] ?? [], preview };
}
