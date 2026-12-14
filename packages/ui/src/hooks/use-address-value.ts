'use client';

import { useEffect, useState } from 'react';

export function addressWithValue(address: string, name: string, value: string, fallback: string) {
  const url = new URL(address);
  if (value === fallback) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  return url.pathname + url.search + url.hash;
}

function valueInAddress(name: string, fallback: string) {
  return new URLSearchParams(window.location.search).get(name) ?? fallback;
}

export function useAddressValue(name: string, fallback: string) {
  const [value, setValue] = useState(() =>
    typeof window === 'undefined' ? fallback : valueInAddress(name, fallback),
  );
  useEffect(() => {
    const followAddress = () => setValue(valueInAddress(name, fallback));
    window.addEventListener('popstate', followAddress);
    return () => window.removeEventListener('popstate', followAddress);
  }, [name, fallback]);
  const choose = (next: string) => {
    setValue(next);
    window.history.replaceState(
      window.history.state,
      '',
      addressWithValue(window.location.href, name, next, fallback),
    );
  };
  return [value, choose] as const;
}
