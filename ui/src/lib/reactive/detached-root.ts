import { createSubRoot } from "@solid-primitives/rootless";
import { insert, type JSX } from "@solidjs/web";

export function renderSolidSnapshot(view: () => JSX.Element): DocumentFragment {
  return createSubRoot((dispose) => {
    const host = document.createElement("div");
    try {
      insert(host, view());
      const snapshot = document.createDocumentFragment();
      for (const child of host.childNodes) {
        snapshot.append(child.cloneNode(true));
      }
      return snapshot;
    } finally {
      dispose();
    }
  }, null);
}
