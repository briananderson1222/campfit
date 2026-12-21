import { createBrowserClient } from "@supabase/ssr";

export function createClient() {
  // In the isolated preview only, requests stay on the browser's protected
  // origin. Match the server's loopback Supabase storage key on either host.
  if (process.env.NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV === "1" && typeof window !== "undefined") {
    return createBrowserClient(window.location.origin, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      cookieOptions: { name: "sb-127-auth-token" },
    });
  }
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}
