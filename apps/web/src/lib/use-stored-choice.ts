"use client";

import { useEffect, useState } from "react";

/**
 * A choice this device remembers between visits (the stall a POS works, the
 * station a kitchen screen shows). Read after mount, so the server render and
 * the first client render agree.
 */
export function useStoredChoice(key: string): [string | null, (value: string) => void] {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => setValue(localStorage.getItem(key)), [key]);
  const choose = (next: string) => {
    localStorage.setItem(key, next);
    setValue(next);
  };
  return [value, choose];
}
