import { directory } from '@/lib/communities';
import type { Metadata, Viewport } from "next";
import { SiteMetrics } from "@/components/site-metrics";
import { COLLECT_SWITCH } from '@/lib/insight-signals';
import { readRollout } from '@/lib/rollout';
import { ThemeProvider } from "next-themes";
import { SavesProvider } from "@/lib/saves-context";
import { SiteShell } from "@/components/site-shell";
import "./globals.css";

const BASE_URL = directory.origin;
const siteTitle = `${directory.brand} — Find Kids Camps`;
const siteDescription = "Compare kids’ camps by age, activity, schedule and price. Check registration dates and save your picks.";

export const metadata: Metadata = {
  metadataBase: new URL(BASE_URL),
  title: {
    default: siteTitle,
    template: `%s | ${directory.brand}`,
  },
  description: siteDescription,
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: directory.brand,
  },
  openGraph: {
    siteName: directory.brand,
    type: "website",
    locale: "en_US",
    url: BASE_URL,
    title: siteTitle,
    description: siteDescription,
  },
  twitter: {
    card: "summary_large_image",
    title: siteTitle,
    description: siteDescription,
  },
  other: {
    // llms.txt standard — https://llmstxt.org/
    "llms-txt": `${BASE_URL}/llms.txt`,
  },
};

export const viewport: Viewport = {
  themeColor: "#1B4332",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // No maximumScale: pinch-zoom must stay enabled (WCAG 1.4.4).
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      // Provider insight signals are sent only while collection is "on" (lib/insight-signals.ts).
      data-insights={readRollout(COLLECT_SWITCH).mode === 'on' ? 'on' : undefined}
      suppressHydrationWarning
    >
      <body className="min-h-dvh flex flex-col">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <SavesProvider>
            <SiteShell>{children}</SiteShell>
          </SavesProvider>
        </ThemeProvider>
        <SiteMetrics />
      </body>
    </html>
  );
}
