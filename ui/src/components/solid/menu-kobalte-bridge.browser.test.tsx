import { cleanup, render } from "@solidjs/testing-library";
import { createSignal, flush } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import {
  item,
  mountMenu,
  navigationItems,
  openMenu,
  openSurfaces,
  phase,
  surface,
  trigger,
} from "../../test-helpers/solid-menu.tsx";
import { keyFocus, mountControls } from "./menu-contract.test-support.tsx";
import { Menu, type MenuHandle } from "./menu.tsx";
import "../../styles.css";

const extraNodes: Element[] = [];
afterEach(() => {
  cleanup();
  extraNodes.splice(0).forEach((node) => node.remove());
});

function hitTest(element: Element) {
  const rect = element.getBoundingClientRect();
  return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
}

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

it("opens a menu after its insertion moves", async () => {
  const [shown, setShown] = createSignal(true);
  render(() => {
    const menu = (
      <Menu
        id="people"
        label="People"
        lazy="while-open"
        items={[{ id: "expand", label: "Expand" }]}
      />
    );
    return <>{shown() ? menu : undefined}</>;
  });
  flush();
  setShown(false);
  flush();
  setShown(true);
  flush();
  await openMenu();
  expect(surface().querySelector('[data-value="expand"]')).not.toBeNull();
});

it("keeps the registry's Escape, dismissal, and top layer inside a modal dialog", async () => {
  const dialog = document.createElement("dialog");
  document.body.append(dialog);
  extraNodes.push(dialog);
  const [veto, setVeto] = createSignal(false);
  let handle!: MenuHandle;
  render(
    () => (
      <Menu
        id="people"
        label="People"
        items={navigationItems}
        onEscape={() => veto()}
        ref={(value) => (handle = value)}
      />
    ),
    { container: dialog },
  );
  flush();
  dialog.showModal();
  const windowKeys: string[] = [];
  const onWindowKey = (event: KeyboardEvent) => windowKeys.push(event.key);
  window.addEventListener("keydown", onWindowKey);
  try {
    await openMenu();
    await openMenu("people-assign");
    expect(
      item("Ada Rivera", "people-assign").contains(hitTest(item("Ada Rivera", "people-assign"))),
    ).toBe(true);

    // The deepest level closes first; a veto keeps the root open on the next Escape.
    await userEvent.keyboard("{Escape}");
    await phase(surface("people-assign"), "hidden");
    expect(handle.overlay.open).toBe(true);
    setVeto(true);
    flush();
    await userEvent.keyboard("{Escape}");
    expect(handle.overlay.open).toBe(true);
    setVeto(false);
    flush();
    await userEvent.keyboard("{Escape}");
    await phase(surface(), "hidden");
    expect(dialog.open).toBe(true);
    expect(windowKeys).not.toContain("Escape");

    await openMenu();
    await openMenu("people-assign");
    const hides: EventTarget[] = [];
    const onHide = (event: Event) => hides.push(event.target!);
    surface().addEventListener("overlay-hide", onHide);
    await userEvent.click(dialog, { position: { x: 2, y: 2 } });
    await phase(surface(), "hidden");
    surface().removeEventListener("overlay-hide", onHide);
    expect(hides.filter((target) => target === surface())).toHaveLength(1);
  } finally {
    window.removeEventListener("keydown", onWindowKey);
    dialog.close();
  }
});

it("leaves Escape to the registry when focus stays on the root trigger", async () => {
  const onEscape = vi.fn(() => true);
  const view = mountMenu({ onEscape });
  await openMenu();
  trigger().focus();
  await userEvent.keyboard("{Escape}");
  expect(onEscape).toHaveBeenCalledOnce();
  expect(view.handle.overlay.open).toBe(true);
  expect(surface().matches(":popover-open")).toBe(true);
});

it("leaves unrelated Escape defaults to the page while a mounted menu is closed", async () => {
  mountMenu();
  const dialog = document.createElement("dialog");
  dialog.append(document.createElement("button"));
  document.body.append(dialog);
  extraNodes.push(dialog);
  const prevented: boolean[] = [];
  const onWindowKey = (event: KeyboardEvent) => prevented.push(event.defaultPrevented);
  window.addEventListener("keydown", onWindowKey);
  try {
    dialog.showModal();
    await userEvent.keyboard("{Escape}");
    expect(prevented).toEqual([false]);
    expect(dialog.open).toBe(false);
  } finally {
    window.removeEventListener("keydown", onWindowKey);
  }
});

it("keeps typing and hover from moving focus out of a menu search field", async () => {
  mountControls((controls) => ({
    items: [
      {
        kind: "content",
        id: "search",
        content: <input ref={controls.ref()} data-search aria-label="Find person" />,
      },
      ...navigationItems,
    ],
  }));
  await openMenu();
  const search = surface().querySelector<HTMLInputElement>("input")!;
  search.focus();
  await userEvent.keyboard("ada");
  await keyFocus("{Home}", search);
  await keyFocus("{End}", search);
  await userEvent.keyboard("{ArrowLeft}y{ArrowRight}z");
  expect(search.value).toBe("adyaz");
  await userEvent.hover(item("Archive"));
  expect(document.activeElement).toBe(search);
  expect(search.value).toBe("adyaz");
});

it("closes a hovered submenu for a sibling row but keeps it across diagonal travel", async () => {
  mountMenu();
  await openMenu();
  await userEvent.hover(trigger("people-assign"));
  await phase(surface("people-assign"), "open");
  await userEvent.hover(item("Archive"));
  await phase(surface("people-assign"), "hidden");
  expect(openSurfaces()).toEqual([surface()]);

  // Travel diagonally from the trigger's far edge across the next row into the submenu.
  const from = trigger("people-assign").getBoundingClientRect();
  await userEvent.hover(trigger("people-assign"), {
    position: { x: from.width - 4, y: from.height / 2 },
  });
  await phase(surface("people-assign"), "open");
  const to = item("Grace Kim", "people-assign").getBoundingClientRect();
  const start = { x: from.right - 4, y: from.top + from.height / 2 };
  const end = { x: to.left + 8, y: to.bottom - 4 };
  for (let step = 1; step <= 6; step += 1) {
    const x = start.x + ((end.x - start.x) * step) / 6;
    const y = start.y + ((end.y - start.y) * step) / 6;
    const target = document.elementFromPoint(x, y)!;
    const box = target.getBoundingClientRect();
    await userEvent.hover(target, { position: { x: x - box.left, y: y - box.top } });
  }
  expect(surface("people-assign").matches(":popover-open")).toBe(true);
  expect(surface("people-move").matches(":popover-open")).toBe(false);
});

it("keeps idle mounted root menus off scroll listeners and bounds global listeners", () => {
  const added: Record<string, number> = {};
  const count = (target: EventTarget, name: string) => {
    const original = target.addEventListener.bind(target);
    return vi.spyOn(target, "addEventListener").mockImplementation((type, ...rest) => {
      added[`${name}:${type}`] = (added[`${name}:${type}`] ?? 0) + 1;
      original(type, ...rest);
    });
  };
  const spies = [count(document, "document"), count(window, "window")];
  try {
    render(() => (
      <>
        {Array.from({ length: 100 }, (_, index) => (
          <Menu
            id={`row-${index}`}
            label={`Row ${index}`}
            items={[
              { id: "open", label: "Open" },
              { id: "more", label: "More", children: [{ id: "archive", label: "Archive" }] },
            ]}
          />
        ))}
      </>
    ));
    flush();
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  const total = (prefix: string) =>
    Object.entries(added)
      .filter(([key]) => key.startsWith(prefix))
      .reduce((sum, [, value]) => sum + value, 0);
  // Closed menus run no Floating UI and attach no outside-dismiss listeners; the registry's
  // document listeners are shared. Kobalte's DismissableLayer keeps a window Escape shortcut
  // (keydown, keyup, blur, contextmenu) per mounted content: 8 for this menu today.
  expect(Object.keys(added).filter((key) => key.endsWith(":scroll"))).toEqual([]);
  expect(total("document:")).toBeLessThanOrEqual(12);
  expect(total("window:")).toBeLessThanOrEqual(100 * 8 + 4);
});
