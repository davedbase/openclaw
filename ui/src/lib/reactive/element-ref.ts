import { onCleanup, onSettled } from "solid-js";

export function connectedElementRef<T extends Element>() {
  let current: T | undefined;
  return {
    read: () => (current?.isConnected ? current : null),
    bind: (element: T) => {
      current = element;
      return () => {
        if (current === element) {
          current = undefined;
        }
      };
    },
  };
}

export function elementRef<T extends Element>(
  register: ((element: T) => void | (() => void)) | undefined,
): (element: T) => void {
  let release: void | (() => void);
  // Releases may write their registry, so a settled owner releases from a
  // returned cleanup; onCleanup writes throw in dev.
  let settled = false;
  onSettled(() => {
    settled = true;
    return () => release?.();
  });
  onCleanup(() => {
    if (!settled) {
      release?.();
    }
  });
  return (element) => {
    release?.();
    release = register?.(element);
  };
}
