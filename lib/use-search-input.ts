"use client";

import { useCallback, useState } from "react";

export function useSearchInput() {
  const [query, setQuery] = useState("");
  // React preserves text typed before hydration in the DOM, but those input
  // events can predate its listeners. Read once when the element attaches.
  const inputRef = useCallback((input: HTMLInputElement | null) => {
    if (input?.value) setQuery(input.value);
  }, []);
  return { query, setQuery, inputRef };
}
