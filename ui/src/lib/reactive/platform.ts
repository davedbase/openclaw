import { createEventSignal } from "@solid-primitives/event-listener";
import { createMemo } from "solid-js";

/** Whether the document can present work; re-read on each native visibility change. */
export function createDocumentVisibility() {
  const ownerDocument = document;
  const changed = createEventSignal(ownerDocument, "visibilitychange");
  return createMemo(() => {
    changed();
    return ownerDocument.visibilityState !== "hidden";
  });
}
