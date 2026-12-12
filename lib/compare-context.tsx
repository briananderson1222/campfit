"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  ReactNode,
} from "react";

const MAX_COMPARE = 3;
const EMPTY_SELECTION: string[] = [];
const STORAGE_KEY = "campfit_compare";

interface CompareContextValue {
  compareList: string[]; // slugs
  isComparing: (slug: string) => boolean;
  toggleCompare: (slug: string) => void;
  clearCompare: () => void;
  setComparison: (slugs: string[]) => void;
}

const CompareContext = createContext<CompareContextValue>({
  compareList: [],
  isComparing: () => false,
  toggleCompare: () => {},
  clearCompare: () => {},
  setComparison: () => {},
});

export function CompareProvider({ children, community }: { children: ReactNode; community: string }) {
  const key = `${STORAGE_KEY}:${community}`;
  const [selection, setCompareList] = useState<string[] | null>(null);
  const compareList = selection ?? EMPTY_SELECTION;

  // Load from sessionStorage on mount
  useEffect(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(key) ?? "[]");
      if (Array.isArray(stored)) {
        setCompareList(prev => prev ?? stored.filter(s => typeof s === "string").slice(0, MAX_COMPARE));
      }
    } catch {}
  }, [key]);

  // Persist on change
  useEffect(() => {
    try {
      if (selection) sessionStorage.setItem(key, JSON.stringify(selection));
    } catch {}
  }, [selection, key]);

  const isComparing = useCallback(
    (slug: string) => compareList.includes(slug),
    [compareList]
  );

  const toggleCompare = useCallback((slug: string) => {
    setCompareList((current) => {
      const prev = current ?? [];
      if (prev.includes(slug)) return prev.filter((s) => s !== slug);
      if (prev.length >= MAX_COMPARE) return prev; // at max
      return [...prev, slug];
    });
  }, []);

  const clearCompare = useCallback(() => setCompareList([]), []);

  return (
    <CompareContext.Provider
      value={{ compareList, isComparing, toggleCompare, clearCompare, setComparison: setCompareList }}
    >
      {children}
    </CompareContext.Provider>
  );
}

export function useCompare() {
  return useContext(CompareContext);
}
