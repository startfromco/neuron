import { useEffect, useState } from 'react';
import { nextTurn } from '../shared/due';

/** The Mac may sleep past a turn, and a timer waits for as long as it was set once awake: none is set for longer. */
const LOOK = 60_000;

/**
 * The moment Tasks with these Due dates are worded from. It moves on when their words or whether they
 * are Overdue change: at midnight and when a due time arrives, and whenever the window comes back to the front.
 */
export function useNow(dues: readonly string[]): Date {
  const [now, setNow] = useState(() => new Date());
  const key = dues.join(' ');
  useEffect(() => {
    const turn = nextTurn(key ? key.split(' ') : [], now).getTime();
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const left = turn - Date.now();
      if (left <= 0) setNow(new Date());
      else timer = setTimeout(look, Math.min(left, LOOK));
    };
    look();
    const tick = () => setNow(new Date());
    window.addEventListener('focus', tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', tick);
    };
  }, [key, now]);
  return now;
}
