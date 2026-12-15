import { createEventSignal } from "@solid-primitives/event-listener";
import { createMemo } from "solid-js";

export function createDocumentVisibility() {
  const ownerDocument = document;
  const changed = createEventSignal(ownerDocument, "visibilitychange");
  return createMemo(() => {
    changed();
    return ownerDocument.visibilityState !== "hidden";
  });
}
