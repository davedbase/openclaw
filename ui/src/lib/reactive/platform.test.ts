import { createRoot, flush } from "solid-js";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { createDocumentVisibility } from "./platform.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function owned<T>(create: () => T) {
  const root = createRoot((dispose) => ({ value: create(), dispose }));
  onTestFinished(root.dispose);
  return root;
}

it("follows native visibility changes until the reader is disposed", () => {
  let state: DocumentVisibilityState = "hidden";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
  const retired = owned(createDocumentVisibility);
  const reactive = owned(createDocumentVisibility);
  flush();
  expect([retired.value(), reactive.value()]).toEqual([false, false]);
  state = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  flush();
  expect([retired.value(), reactive.value()]).toEqual([true, true]);
  retired.dispose();
  state = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  flush();
  expect([retired.value(), reactive.value()]).toEqual([true, false]);
});

it("keeps visibility scoped to its document", () => {
  const mainDocument = document;
  const iframe = mainDocument.body.appendChild(mainDocument.createElement("iframe"));
  onTestFinished(() => iframe.remove());
  const frameDocument = iframe.contentDocument!;
  vi.spyOn(mainDocument, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(frameDocument, "visibilityState", "get").mockReturnValue("hidden");
  const main = owned(createDocumentVisibility);
  vi.stubGlobal("document", frameDocument);
  const frame = owned(createDocumentVisibility);
  vi.stubGlobal("document", mainDocument);
  flush();
  expect([main.value(), frame.value()]).toEqual([true, false]);
});
