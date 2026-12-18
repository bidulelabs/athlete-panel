import { useState, useEffect } from 'react';
const key = 'athlete-panel.trainer.display.v1';
export type Preferences = {
  step: number;
  smooth: number;
  muted: boolean;
  auto: boolean;
  bias: number;
};
const initial: Preferences = { step: 5, smooth: 3, muted: false, auto: false, bias: 100 };
export function usePreferences() {
  const [prefs, setPrefs] = useState(initial);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(key) ?? '{}') as Preferences;
      setPrefs({
        step: [1, 2, 5, 10].includes(p.step) ? p.step : 5,
        smooth: [0, 1, 3, 5].includes(p.smooth) ? p.smooth : 3,
        muted: p.muted === true,
        auto: p.auto === true,
        bias: Number.isInteger(p.bias) && p.bias >= 50 && p.bias <= 150 ? p.bias : 100,
      });
    } catch {
      /* Defaults also work when storage is disabled. */
    }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded)
      try {
        localStorage.setItem(key, JSON.stringify(prefs));
      } catch {
        /* In-memory preferences remain available. */
      }
  }, [prefs, loaded]);
  return { prefs, update: (patch: Partial<Preferences>) => setPrefs((p) => ({ ...p, ...patch })) };
}
