"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useLang } from "@/lib/i18n/lang-context";

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function useCampFitInstall() {
  const [prompt, setPrompt] = useState<InstallEvent | null>(null);
  const [platform, setPlatform] = useState<"ios" | "android" | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        console.warn("CampFit offline fallback unavailable");
      });
    }
    const standalone = window.matchMedia("(display-mode: standalone)");
    const syncDisplay = () => setInstalled(standalone.matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true);
    syncDisplay();
    if (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
      setPlatform("ios");
    } else if (/Android/.test(navigator.userAgent)) {
      setPlatform("android");
    }

    function onPrompt(event: Event) {
      event.preventDefault();
      setPrompt(event as InstallEvent);
    }
    const onInstalled = () => setInstalled(true);
    standalone.addEventListener("change", syncDisplay);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      standalone.removeEventListener("change", syncDisplay);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install() {
    if (!prompt) return;
    setPrompt(null);
    try {
      await prompt.prompt();
      if ((await prompt.userChoice).outcome === "accepted") setInstalled(true);
    } catch {
      // The browser may expire a prompt. Mobile users can still use its menu.
    }
  }

  return { platform, installed, install: prompt ? install : null };
}

export type InstallOptions = ReturnType<typeof useCampFitInstall>;

export function InstallCampFit({ options }: { options: InstallOptions }) {
  const { lang } = useLang();
  const { platform, installed, install } = options;
  if (installed || (!platform && !install)) return null;
  const spanish = lang === "es";
  const label = <>
    <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
    {spanish ? "Instalar CampFit" : "Install CampFit"}
  </>;
  const style = "flex min-h-11 items-center gap-2 text-sm font-semibold cursor-pointer underline underline-offset-4";
  if (install) return <button type="button" onClick={install} className={style}>{label}</button>;

  return (
    <details>
      <summary className={style}>{label}</summary>
      <p className="pb-2 text-sm">
        {platform === "ios"
          ? spanish
            ? "En Safari, toca Compartir y elige Agregar a Inicio. Activa Abrir como app web si aparece y toca Agregar."
            : "In Safari, tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add."
          : spanish
            ? "En Chrome, abre el menú ⋮ y elige Agregar a la pantalla principal o Instalar aplicación."
            : "In Chrome, open the ⋮ menu and choose Add to Home screen or Install app."}
      </p>
    </details>
  );
}
