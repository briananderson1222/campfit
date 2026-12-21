"use client";

import { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { count } from '@/components/site-metrics';
import { usePathname, useRouter } from "next/navigation";
import { LangProvider } from "@/lib/i18n/lang-context";
import { RewardText, SaveLimitOffer } from "@/components/premium/limit-offer";

interface SavesContextValue {
  savedIds: Set<string>;
  isSaved: (campId: string) => boolean;
  isSaving: (campId: string) => boolean;
  setSaved: (campId: string, save: boolean) => Promise<boolean>;
}

const SavesContext = createContext<SavesContextValue | null>(null);

export function SavesProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [rewarded, setRewarded] = useState(false);
  const [limitHit, setLimitHit] = useState<{ campId: string; limit: number } | null>(null);
  const revision = useRef(0);

  useEffect(() => {
    const current = revision.current;
    const controller = new AbortController();
    fetch("/api/saves", { signal: controller.signal })
      .then(r => r.json())
      .then(({ savedIds: ids }) => {
        if (revision.current === current && Array.isArray(ids)) setSavedIds(new Set(ids));
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage("Could not load saved camps. Refresh to try again.");
      });
    return () => controller.abort();
  }, [path]);

  const setSaved = useCallback(async (campId: string, save: boolean) => {
    if (pending.has(campId)) return false;
    setPending(prev => new Set(prev).add(campId));
    setMessage('');
    setRewarded(false);
    setLimitHit(null);
    try {
      const res = await fetch(save ? "/api/saves" : "/api/saves?campId=" + encodeURIComponent(campId), {
        method: save ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: save ? JSON.stringify({ campId }) : undefined,
      });
      if (res.status === 401) {
        router.push("/auth/login?next=" + encodeURIComponent(window.location.pathname + window.location.search));
        return false;
      }
      if (res.status === 403) {
        const { limit } = await res.json();
        if (!limit) throw new Error();
        // Offer Premium beside the free ways to make room (components/premium/limit-offer.tsx).
        setLimitHit({ campId, limit });
        return false;
      }
      const result = await res.json();
      if (!res.ok || !result.success) throw new Error();
      if (save) count('camp_saved');
      if (result.rewarded) {
        setRewarded(true);
        router.refresh();
      }
      revision.current++;
      setSavedIds(prev => {
        const ids = new Set(prev);
        if (save) ids.add(campId);
        else ids.delete(campId);
        return ids;
      });
      return true;
    } catch {
      setMessage("Could not update saved camps. Try again.");
      return false;
    } finally {
      setPending(prev => {
        const ids = new Set(prev);
        ids.delete(campId);
        return ids;
      });
    }
  }, [pending, router]);

  return (
    <SavesContext.Provider value={{ savedIds, setSaved, isSaved: id => savedIds.has(id), isSaving: id => pending.has(id) }}>
      {children}
      {limitHit && <LangProvider><SaveLimitOffer key={limitHit.campId} {...limitHit} onClose={() => setLimitHit(null)} /></LangProvider>}
      {rewarded && !limitHit && <div role="alert" className="save-message fixed bottom-[calc(1rem+var(--safe-bottom))] left-[calc(1rem+var(--safe-left))] right-[calc(1rem+var(--safe-right))] mx-auto max-w-md z-50 rounded-xl bg-bark-700 text-white p-4 shadow-lg">
        <LangProvider><RewardText /></LangProvider> <button className="underline" onClick={() => setRewarded(false)}>Dismiss</button>
      </div>}
      {message && !limitHit && <div role="alert" className="save-message fixed bottom-[calc(1rem+var(--safe-bottom))] left-[calc(1rem+var(--safe-left))] right-[calc(1rem+var(--safe-right))] mx-auto max-w-md z-50 rounded-xl bg-bark-700 text-white p-4 shadow-lg">
        {message} <button className="underline" onClick={() => setMessage('')}>Dismiss</button>
      </div>}
    </SavesContext.Provider>
  );
}

export function useSaves() {
  const value = useContext(SavesContext);
  if (!value) throw new Error("Missing SavesProvider");
  return value;
}
