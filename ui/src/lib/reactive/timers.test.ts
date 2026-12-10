import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { createTimeout } from "./timers.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("re-arms a reactive deadline from its full delay, keeps it across equal refreshes, and stops", () => {
  const callback = vi.fn();
  const [source, setSource] = createSignal<{ delay?: number }>({ delay: 100 });
  const dispose = createRoot((disposeRoot) => {
    createTimeout(callback, () => source().delay);
    return disposeRoot;
  });
  onTestFinished(dispose);
  flush();
  const setDelay = (delay?: number) => {
    setSource({ delay });
    flush();
  };
  const advance = (milliseconds: number, calls: number) => {
    vi.advanceTimersByTime(milliseconds);
    expect(callback).toHaveBeenCalledTimes(calls);
  };

  advance(50, 0);
  setDelay(100);
  advance(50, 1);
  setDelay(200);
  advance(100, 1);
  setDelay(50);
  advance(49, 1);
  advance(1, 2);
  setDelay(100);
  setDelay();
  advance(100, 2);
  setDelay(100);
  dispose();
  advance(100, 2);
});

it("stops an imperatively started timer when its owner disposes", () => {
  const callback = vi.fn();
  const { timer, dispose } = createRoot((disposeRoot) => ({
    timer: createTimeout(callback, 100),
    dispose: disposeRoot,
  }));
  timer.start();
  vi.advanceTimersByTime(50);
  dispose();
  vi.advanceTimersByTime(100);
  expect(callback).not.toHaveBeenCalled();
});
