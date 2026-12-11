import { afterEach, expect, it, vi } from "vitest";
import { cleanupSolid, mountSolid } from "../test-helpers/mount-solid.ts";
import { waitForSolid } from "../test-helpers/solid-settle.ts";
import { Picker } from "./select-picker.ts";
import "../styles/base.css";

// Its own file: the window component must not have loaded before this picker mounts.
afterEach(() => {
  cleanupSolid();
  document.body.replaceChildren();
});

it("keeps the first ArrowDown after opening a windowed picker", async () => {
  // Observe the request instead of polling the resource buffer: in a full run the
  // shared browser page fills that buffer, which then records no new entries.
  const windowRequest = Promise.withResolvers<string>();
  const observer = new PerformanceObserver((list) => {
    const entry = list
      .getEntries()
      .find((resource) => new URL(resource.name).pathname.endsWith("/select-picker-window.tsx"));
    if (entry) {
      windowRequest.resolve(entry.name);
    }
  });
  observer.observe({ type: "resource", buffered: true });
  const container = document.createElement("div");
  container.style.width = "420px";
  document.body.append(container);
  mountSolid(
    () =>
      Picker({
        params: {
          label: "Model",
          value: "model-500",
          options: Array.from({ length: 1000 }, (_, index) => ({
            value: `model-${index}`,
            label: `Model ${String(index).padStart(4, "0")}`,
          })),
          searchable: true,
          windowed: () => "",
          onChange: vi.fn(),
        },
      }),
    { container },
  );
  const picker = container.querySelector("openclaw-select-picker")!;
  await picker.updateComplete;
  // The closed picker requests its window; once that module has evaluated, open it.
  const request = await windowRequest.promise;
  observer.disconnect();
  await import(/* @vite-ignore */ request);
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  const key = async (name: string) => {
    const target =
      picker.querySelector<HTMLElement>("[data-picker-focus]") ?? picker.querySelector("button")!;
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
    );
    await picker.updateComplete;
  };
  await key("ArrowDown");
  await key("ArrowDown");
  const input = picker.querySelector<HTMLInputElement>("input")!;
  await waitForSolid(() =>
    expect(
      document.getElementById(input.getAttribute("aria-activedescendant") ?? "")?.dataset.value,
    ).toBe("model-501"),
  );
});
