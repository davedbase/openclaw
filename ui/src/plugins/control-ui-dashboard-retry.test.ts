/* @vitest-environment jsdom */

import { expect, it, onTestFinished, vi } from "vitest";
import "./control-ui-dashboard.tsx";

const board = vi.hoisted(() => ({ renders: 0, retry: Promise.withResolvers<string>() }));

// The first render fails; the retry waits on a read that has never had a value.
vi.mock("./control-ui-dashboard-board.tsx", async () => {
  const { createMemo } = await import("solid-js");
  return {
    PluginSessionDashboardBoard: () => {
      if (++board.renders === 1) {
        throw new Error("Board unavailable");
      }
      const read = createMemo(() => board.retry.promise);
      return createMemo(() => read()) as unknown as Element;
    },
  };
});

it("clears a first-load failure while its retry is pending", async () => {
  const element = document.createElement("openclaw-plugin-session-dashboard");
  document.body.append(element);
  onTestFinished(() => element.remove());
  await element.updateComplete;
  element.querySelector<HTMLButtonElement>(".plugin-session-dashboard__toggle")!.click();
  const body = element.querySelector(".plugin-session-dashboard__body")!;
  await vi.waitFor(() =>
    expect(body.querySelector("[role=alert]")?.textContent).toBe("Board unavailable"),
  );

  body.querySelector<HTMLButtonElement>("button")!.click();
  await vi.waitFor(() => expect(body.textContent).toBe(""));
  expect(board.renders).toBe(2);

  board.retry.resolve("Board");
  await vi.waitFor(() => expect(body.textContent).toBe("Board"));
});
