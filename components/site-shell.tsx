"use client";

import { CompareProvider } from "@/lib/compare-context";
import { CommunityProvider } from "@/lib/community-context";
import { useParams, usePathname } from "next/navigation";
import { useCampFitInstall } from "./install-campfit";
import { Nav } from "@/components/nav";
import { Footer } from "@/components/footer";
import { CompareBar } from "@/components/compare-bar";
import { LangProvider } from "@/lib/i18n/lang-context";
import { AdsenseLoader } from "@/components/adsense-loader";

export function SiteShell({ children }: { children: React.ReactNode }) {
  const install = useCampFitInstall();
  const pathname = usePathname();
  const { community = "denver" } = useParams<{ community?: string }>();
  const isAdmin = pathname.startsWith("/admin");

  if (isAdmin) return <>{children}</>;

  return (
    <LangProvider>
      {pathname !== "/invite" && !pathname.startsWith("/auth/") && <AdsenseLoader />}
      <CommunityProvider slug={community} displayName={community}>
        <CompareProvider key={community} community={community}>
          <Nav install={install} />
          <main className="flex-1">{children}</main>
          <Footer install={install} />
          {pathname.startsWith("/c/") && !pathname.endsWith("/compare") && <CompareBar />}
        </CompareProvider>
      </CommunityProvider>
    </LangProvider>
  );
}
