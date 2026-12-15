import { makePausableTimer, type PausableTimer } from "@solid-primitives/timer";
import { createEffect, createMemo, onCleanup } from "solid-js";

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
