import { useEffect, useState } from 'react';

interface BatteryManager extends EventTarget {
  readonly level: number;
}

interface NavigatorWithBattery extends Navigator {
  getBattery?: () => Promise<BatteryManager>;
}

/** Reads the real device battery percentage when navigator.getBattery is supported, otherwise null. */
export function useBattery(): number | null {
  const [percent, setPercent] = useState<number | null>(null);

  useEffect(() => {
    const nav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithBattery) : null;
    if (!nav?.getBattery) return;

    let active = true;
    let manager: BatteryManager | null = null;

    const update = () => {
      if (!active || !manager) return;
      setPercent(Math.round(manager.level * 100));
    };

    nav
      .getBattery()
      .then((bat) => {
        if (!active) return;
        manager = bat;
        update();
        bat.addEventListener('levelchange', update);
      })
      .catch(() => {
        if (active) setPercent(null);
      });

    return () => {
      active = false;
      manager?.removeEventListener('levelchange', update);
    };
  }, []);

  return percent;
}
