'use client';

import { useState } from 'react';

export function addressWithValue(address: string, name: string, value: string, fallback: string) {
  const url = new URL(address);
  if (value === fallback) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  return url.pathname + url.search + url.hash;
}

export function useAddressValue(name: string, fallback: string) {
  const [value, setValue] = useState(() =>
    typeof window === 'undefined'
      ? fallback
      : (new URLSearchParams(window.location.search).get(name) ?? fallback),
  );
  const choose = (next: string) => {
    setValue(next);
    window.history.replaceState(
      null,
      '',
      addressWithValue(window.location.href, name, next, fallback),
    );
  };
  return [value, choose] as const;
}
