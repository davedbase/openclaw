import { makePausableTimer, type PausableTimer } from "@solid-primitives/timer";
import { createEffect, createMemo, onCleanup } from "solid-js";

/**
 * An owned `makePausableTimer`: owner disposal stops it. A reactive delay re-arms
 * it from the full delay on each change and `undefined` disarms it; upstream's
 * reactive timers instead carry the elapsed fraction or fire only once.
 */
export function createTimeout(
  callback: () => void,
  delay: number | (() => number | undefined) = 0,
): PausableTimer {
  const timer = makePausableTimer(callback, typeof delay === "number" ? delay : false);
  onCleanup(timer.stop);
  if (typeof delay === "function") {
    createEffect(createMemo(delay), (milliseconds) => {
      if (milliseconds === undefined) {
        return undefined;
      }
      timer.setDelay(milliseconds);
      timer.start();
      return timer.stop;
    });
  }
  return timer;
}
