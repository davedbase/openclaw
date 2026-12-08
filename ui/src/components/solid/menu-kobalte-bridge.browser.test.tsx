import { cleanup, render } from "@solidjs/testing-library";
import { createSignal, flush } from "solid-js";
import { afterEach, expect, it } from "vitest";
import { openMenu, surface } from "../../test-helpers/solid-menu.tsx";
import { Menu } from "./menu.tsx";

afterEach(cleanup);

it("opens a menu created before its insertion", async () => {
  const [shown, setShown] = createSignal(false);
  render(() => {
    const menu = <Menu id="people" label="People" items={[{ id: "archive", label: "Archive" }]} />;
    return <>{shown() ? menu : undefined}</>;
  });
  flush();
  setShown(true);
  flush();
  await openMenu();
  expect(surface().querySelector('[data-value="archive"]')).not.toBeNull();
});
