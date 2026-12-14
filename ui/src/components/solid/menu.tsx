import { DropdownMenu } from "@kobalte/core/dropdown-menu";
import { I18nProvider } from "@kobalte/core/i18n";
import { Context as PopperContext, type PopperContextValue } from "@kobalte/core/popper";
import { eventListener } from "@solid-primitives/event-listener";
import { dynamic, type JSX } from "@solidjs/web";
import { For, Show, createMemo, createSignal, merge, onSettled, untrack } from "solid-js";
import { RTL_LOCALES } from "../../../../src/shared/control-ui-locale.ts";
import { acquireNativeOverlaySurface } from "../../lib/native-overlay-occlusion.ts";
import { shouldHandleNavigationClick } from "../../lib/navigation-click.ts";
import { focusProgrammatically } from "../../lib/programmatic-focus.ts";
import { getLocale } from "../../lib/reactive/i18n.ts";
import { createAnchoredOverlay } from "../../lib/reactive/overlay-anchor.ts";
import { findMenuSearch, registerMenuShortcuts } from "../menu-shortcuts.ts";
import { observeMenuSpacing } from "../menu-spacing.ts";
import type { OverlayPlacement } from "../overlay-anchor.ts";
import { createOverlay, type Overlay } from "../overlay-lifecycle.ts";
import { registryFor, routeOverlayKeydown } from "../overlay-registry.ts";
import { Icon } from "./icon.tsx";
import {
  compareMenuElements,
  createMenuControls,
  focusMenuRow,
  MENU_FORM_CONTROL_SELECTOR,
  ownsMenuTarget,
  type MenuControls,
} from "./menu-form-controls.ts";
import { useOverlayControl } from "./overlay-control.ts";
import { retainShadowStyles } from "./shadow-styles.ts";
import kbdStyles from "../kbd.css?inline";
import overlayStyles from "./overlay-shadow.css?inline";
import "./overlay.css";

export { createMenuControls, type MenuControls } from "./menu-form-controls.ts";

/** Row attributes from Kobalte and the menu; custom rows spread the whole object. */
export type MenuItemBindings = Pick<
  JSX.HTMLAttributes<HTMLElement>,
  | "id"
  | "role"
  | "tabindex"
  | "aria-label"
  | "aria-disabled"
  | "aria-checked"
  | "aria-labelledby"
  | "aria-describedby"
> & {
  [name: `data-${string}`]: string | number | boolean | undefined;
  ref?: (element: HTMLElement) => void;
  onClick?: (event: MouseEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onFocus?: (event: FocusEvent) => void;
  onFocusIn?: (event: FocusEvent) => void;
  onMouseDown?: (event: MouseEvent) => void;
  onPointerDown?: (event: PointerEvent) => void;
  onPointerUp?: (event: PointerEvent) => void;
  onPointerMove?: (event: PointerEvent) => void;
  onPointerLeave?: (event: PointerEvent) => void;
};

export type MenuItem = {
  kind?: "item";
  id: string;
  label: string;
  href?: string;
  /** Compound rows can contain independently focusable controls. */
  as?: "div";
  attributes?: Omit<
    JSX.ButtonHTMLAttributes<HTMLButtonElement>,
    "id" | "ref" | "onClick" | "onContextMenu"
  > &
    Pick<JSX.AnchorHTMLAttributes<HTMLAnchorElement>, "target" | "rel"> & {
      id?: string;
      onClick?: (event: MouseEvent) => void;
      onContextMenu?: (event: MouseEvent) => void;
      [name: `data-${string}`]: string | number | boolean | undefined;
    };
  icon?: JSX.Element;
  details?: JSX.Element;
  labelClass?: string;
  disabled?: boolean;
  /** A disabled leaf can receive focus to explain its state; activation remains blocked. */
  focusableWhenDisabled?: boolean;
  checked?: boolean;
  type?: "checkbox" | "radio";
  class?: JSX.ClassValue;
  variant?: "danger";
  /** Lazy branches construct their entries on first open. */
  children?: readonly MenuEntry[] | (() => readonly MenuEntry[]);
  content?: JSX.Element;
  trigger?: JSX.Element;
  closeOnSelect?: boolean;
  onBeforeShow?(event: Event): void;
  render?: (attributes: MenuItemBindings) => JSX.Element;
};
export type MenuEntry =
  | MenuItem
  | { kind: "content"; id: string; content: JSX.Element }
  | {
      kind: "group";
      id: string;
      class?: string;
      items: readonly MenuEntry[];
      /** Invoke inside an async boundary to render resolved rows with native item bindings. */
      render?: (renderItems: (items: () => readonly MenuEntry[]) => JSX.Element) => JSX.Element;
    };

export type MenuHandle = {
  overlay: Overlay;
  open(): boolean;
  close(): boolean;
  focusFirst(): void;
  itemElements(): readonly HTMLElement[];
  itemElement(id: string): HTMLElement | undefined;
};

/** Close through the owner even when a menu surface has moved into the top layer. */
export function closeMenusWithin(root: Pick<Node, "contains"> & { ownerDocument: Document }): void {
  for (const overlay of registryFor(root.ownerDocument).members.keys()) {
    if (
      overlay.open &&
      overlay.surface.getAttribute("role") === "menu" &&
      (root.contains(overlay.surface) || (overlay.trigger && root.contains(overlay.trigger)))
    ) {
      overlay.request(false);
    }
  }
}

export type MenuProps = {
  /** Stable for this mount; remount the menu to change its identity. */
  id: string;
  label: string;
  items: readonly MenuEntry[];
  /** Shared with this tree's branches; ordinary menu rows register through their item bindings. */
  controls?: MenuControls;
  /** Defer until opened; "while-open" releases transient content after the exit. */
  lazy?: boolean | "while-open";
  trigger?: JSX.Element;
  children?: JSX.Element;
  class?: JSX.HTMLAttributes<HTMLDivElement>["class"];
  panelClass?: JSX.ClassValue;
  triggerClass?: JSX.ClassValue;
  triggerAttributes?: Pick<
    JSX.ButtonHTMLAttributes<HTMLButtonElement>,
    | "title"
    | "style"
    | "tabindex"
    | "aria-hidden"
    | "aria-disabled"
    | "aria-description"
    | "aria-keyshortcuts"
    | "aria-busy"
    | "value"
  > & {
    /** Stable for this mount, like the menu id. */
    id?: string;
    [name: `data-${string}`]: string | number | boolean | undefined;
  };
  placement?: OverlayPlacement;
  dir?: "ltr" | "rtl";
  open?: boolean;
  disabled?: boolean;
  /** Override the destination when Tab exits the menu; dismissal stays owned here. */
  tabFocusTarget?: (backward: boolean) => HTMLElement | undefined;
  onSelect?: (item: MenuItem, event: CustomEvent<MenuItem>) => void;
  onNavigate?: (link: { href: string; value: string }) => void;
  pointerFocus?: "menu" | "trigger";
  onOpenChange?(open: boolean): void;
  onBeforeShow?(event: Event): void;
  onEscape?(event: KeyboardEvent): boolean;
  onAfterShow?(event: Event): void;
  onBeforeHide?(event: Event): void;
  ref?(handle: MenuHandle): void;
};

type MenuTree = { escapeInFlight: boolean; pointing: boolean };
type BranchProps = MenuProps & {
  parent?: Overlay;
  parentRows?: MenuControls;
  root?: Overlay;
  tree?: MenuTree;
};

function itemRole(type: MenuItem["type"]): "menuitem" | "menuitemcheckbox" | "menuitemradio" {
  return type ? `menuitem${type}` : "menuitem";
}

/** CSS anchor positioning owns geometry, so Kobalte's positioner never starts Floating UI. */
const inertPopper: PopperContextValue = {
  currentPlacement: () => "bottom-start",
  contentRef: () => undefined,
  setPositionerRef: () => {},
  setArrowRef: () => {},
};

const NAVIGATION_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"]);

/** Kobalte takes direction from its locale; keep the app locale when it reads the same way. */
function kobalteLocale(dir: "ltr" | "rtl"): string {
  const locale = getLocale();
  return RTL_LOCALES.includes(locale) === (dir === "rtl") ? locale : dir === "rtl" ? "ar" : "en";
}

function isEditable(element: HTMLElement): boolean {
  return element.isContentEditable || element.matches("input, textarea, select");
}

const preventDefault = (event: Event) => event.preventDefault();

/**
 * Menus share native visibility authority; Kobalte owns row navigation, typeahead and pointer
 * intent. Its open state mirrors the overlay, and its open changes are proposals.
 */
export function Menu(props: BranchProps): JSX.Element {
  let trigger!: HTMLButtonElement;
  let surface!: HTMLDivElement;
  const initialIdentity = untrack(() => ({
    id: props.id,
    triggerId: props.parent
      ? `${props.id}:trigger`
      : (props.triggerAttributes?.id ?? `${props.id}:trigger`),
    parent: props.parent,
    parentRows: props.parentRows,
    root: props.root,
    tree: props.tree ?? { escapeInFlight: false, pointing: false },
    lazy: props.lazy,
  }));
  const sub = Boolean(initialIdentity.parent);
  const direction = () => props.dir ?? (document.documentElement.dir === "rtl" ? "rtl" : "ltr");
  const initialLazy = initialIdentity.lazy;
  const rows = createMenuControls();
  const triggerRowRef = initialIdentity.parentRows?.ref();
  const overlay = createOverlay(initialIdentity.id, initialIdentity.parent, {
    exclusiveGroup: "menu",
    isValid: () =>
      (initialLazy && !control.bodyMounted()) ||
      registeredElements().some((element) =>
        element.matches(
          '[role^="menuitem"], [data-form-control], [data-search], input, textarea, select, button, a[href]',
        ),
      ),
    acquireOcclusion: acquireNativeOverlaySurface,
    onRootChange: (root) =>
      root instanceof ShadowRoot ? retainShadowStyles(root, [overlayStyles, kbdStyles]) : undefined,
    onInitialFocus: (intent) => focusItem(intent),
    onEscape(event) {
      if (props.onEscape?.(event)) {
        return true;
      }
      const target = event.target;
      if (
        target instanceof HTMLInputElement &&
        target.hasAttribute("data-search") &&
        target.value
      ) {
        target.value = "";
        target.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }
      return false;
    },
  });
  const ownRows = () =>
    [...rows.elements]
      .filter((row) => row.isConnected && ownsMenuTarget(overlay, row))
      .toSorted(compareMenuElements);
  const registeredElements = (): HTMLElement[] =>
    [...new Set([...rows.elements, ...(props.controls?.elements ?? [])])]
      .filter((element) => overlay.surface.contains(element))
      .toSorted(compareMenuElements);
  const formControls = (): HTMLElement[] =>
    registeredElements().filter(
      (control) =>
        control.matches(MENU_FORM_CONTROL_SELECTOR) &&
        ownsMenuTarget(overlay, control) &&
        (control.tabIndex >= 0 || control.closest('[role^="menuitem"]')) &&
        !control.matches(':disabled, [aria-disabled="true"]') &&
        !control.closest("[inert]") &&
        control.checkVisibility({ checkVisibilityCSS: true }),
    );
  const ownItems = () =>
    ownRows().filter(
      (item) => !item.matches(':disabled, [aria-disabled="true"]:not([data-disabled-focusable])'),
    );
  const focusItem = (intent: "first" | "last") => {
    const initial =
      intent === "first"
        ? registeredElements().find(
            (node) =>
              node.matches("[data-initial-focus], [autofocus]") &&
              node.closest('[role="menu"]') === overlay.surface,
          )
        : undefined;
    const target =
      initial ??
      (intent === "last"
        ? (ownItems().at(-1) ?? formControls().at(-1))
        : (ownItems()[0] ?? formControls()[0]));
    if (target) {
      focusMenuRow(target);
    }
  };
  const menuRoot = initialIdentity.root ?? overlay;
  const placement = () =>
    props.placement ??
    (initialIdentity.parent
      ? direction() === "rtl"
        ? "left-start"
        : "right-start"
      : "bottom-start");
  // Anchor setup reads this from onSettled; JSX must not create a conditional memo there.
  const childPlacement = (): OverlayPlacement | undefined =>
    placement() === "left-end" || placement() === "right-end"
      ? direction() === "rtl"
        ? "left-end"
        : "right-end"
      : undefined;
  // Activation takes the rendered row's item: re-reading `items` from a click handler would
  // rebuild getter JSX (and its owned refs) outside any owner.
  const activate = (item: MenuItem) => {
    if (item.disabled || item.children) {
      return;
    }
    const event = new CustomEvent("menu-select", { detail: item, bubbles: true, cancelable: true });
    props.onSelect?.(item, event);
    if (!overlay.surface.dispatchEvent(event)) {
      return;
    }
    if (item.href) {
      props.onNavigate?.({ href: item.href, value: item.id });
    }
    if (item.closeOnSelect !== false) {
      menuRoot.request(false, "return");
    }
  };
  const [kobalteOpen, setKobalteOpen] = createSignal(false);
  onSettled(() => overlay.subscribe(setKobalteOpen));
  const searchInput = () =>
    registeredElements().find(
      (node): node is HTMLInputElement =>
        node instanceof HTMLInputElement &&
        node.hasAttribute("data-search") &&
        node.closest('[role="menu"]') === overlay.surface,
    );
  const searchKeydown = eventListener([
    "keydown",
    (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.key.length !== 1 ||
        event.key === " " ||
        event
          .composedPath()
          .some(
            (node) =>
              node instanceof HTMLElement &&
              node.matches("input, textarea, select, [contenteditable=true]"),
          )
      ) {
        return;
      }
      const search = findMenuSearch(overlay.surface);
      if (search) {
        search.focus({ preventScroll: true });
        // Keep native text insertion, but do not activate a parent shortcut or typeahead.
        event.stopImmediatePropagation();
      }
    },
    true,
  ]);
  const control = useOverlayControl(overlay, initialLazy, props, () => content());
  const anchor = createAnchoredOverlay(
    overlay,
    () => trigger,
    () => ({ placement: placement() }),
    { sameRoot: true, parent: initialIdentity.parent, lazy: Boolean(initialLazy) },
  );
  /** Search, Tab and embedded controls keep OpenClaw's model; returns whether it took the key. */
  const ownKeydown = (event: KeyboardEvent, target: HTMLElement): boolean => {
    const { key } = event;
    if (target.matches("input[data-search]") && (key === "ArrowDown" || key === "Enter")) {
      event.preventDefault();
      ownItems()
        .find((item) =>
          Boolean(target.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING),
        )
        ?.focus({ preventScroll: true });
      return true;
    }
    const search = searchInput();
    if (
      search &&
      key === "ArrowUp" &&
      target ===
        ownItems().find((item) =>
          Boolean(search.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING),
        )
    ) {
      event.preventDefault();
      search.focus({ preventScroll: true });
      return true;
    }
    if (
      target instanceof HTMLButtonElement &&
      target.matches(MENU_FORM_CONTROL_SELECTOR) &&
      (key === "ArrowDown" || key === "ArrowUp")
    ) {
      // Embedded buttons enter the rows: from a row's control to its neighbor, otherwise to an end.
      const items = ownItems();
      const row = target.closest<HTMLElement>('[role^="menuitem"]');
      const index = row ? items.indexOf(row) : -1;
      const step = key === "ArrowDown" ? 1 : -1;
      const next =
        index >= 0 ? items.at((index + step) % items.length) : items.at(step > 0 ? 0 : -1);
      event.preventDefault();
      if (next) {
        focusMenuRow(next);
      }
      return true;
    }
    if (key !== "Tab") {
      return false;
    }
    const controls = formControls();
    const row = target.closest<HTMLElement>('[role^="menuitem"]');
    const firstControl = row ? controls.find((element) => row.contains(element)) : undefined;
    if (
      firstControl &&
      ((!event.shiftKey && target === row) || (event.shiftKey && target === firstControl))
    ) {
      event.preventDefault();
      (event.shiftKey ? row : firstControl)?.focus();
      return true;
    }
    const candidates = controls.includes(target)
      ? [...controls, ...ownItems()].toSorted(compareMenuElements)
      : controls;
    const next = (event.shiftKey ? candidates.toReversed() : candidates).find(
      (candidate) =>
        target.compareDocumentPosition(candidate) &
        (event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING),
    );
    if (next) {
      event.preventDefault();
      next.focus();
    } else {
      const destination = props.tabFocusTarget?.(event.shiftKey);
      if (destination) {
        event.preventDefault();
        if (menuRoot.request(false, "none")) {
          destination.focus({ preventScroll: true });
        }
      } else {
        menuRoot.request(false, "return");
      }
    }
    return true;
  };
  // Solid commits Kobalte's focused key after a microtask. When a row holds focus before its key
  // is committed, replay focus first so Kobalte's list reads that row instead of a stale one.
  const replayed = new WeakSet<Event>();
  const replayOnRow = (row: HTMLElement, next: () => Event) => {
    queueMicrotask(() => {
      if (!row.matches(":focus")) {
        return;
      }
      row.dispatchEvent(new FocusEvent("focus"));
      queueMicrotask(() => {
        if (row.matches(":focus")) {
          const event = next();
          replayed.add(event);
          row.dispatchEvent(event);
        }
      });
    });
  };
  // Delegated handlers run inner to outer: rows, this gate, then Kobalte's list.
  const keys = (event: KeyboardEvent) => {
    const target = event.target;
    if (event.isComposing || !(target instanceof HTMLElement)) {
      return;
    }
    if (event.key === "Escape") {
      // The registry closes the deepest overlay; Kobalte's own Escape never runs.
      routeOverlayKeydown(event);
      event.stopPropagation();
      return;
    }
    if (
      event.defaultPrevented ||
      !ownsMenuTarget(overlay, target) ||
      ownKeydown(event, target) ||
      isEditable(target) ||
      target.matches(MENU_FORM_CONTROL_SELECTOR)
    ) {
      event.stopPropagation();
      return;
    }
    if (!target.hasAttribute("data-key")) {
      return;
    }
    if (NAVIGATION_KEYS.has(event.key)) {
      // A key that keeps focus in place (End on the last row) still reveals it; moves reveal on focusin.
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if ((event.key === "Enter" || event.key === " ") && !target.hasAttribute("aria-haspopup")) {
      // Native click keeps activation cancelable and routes links like a pointer.
      event.preventDefault();
      event.stopPropagation();
      target.click();
      return;
    }
    if (
      !replayed.has(event) &&
      !target.hasAttribute("data-highlighted") &&
      (NAVIGATION_KEYS.has(event.key) ||
        (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey))
    ) {
      event.preventDefault();
      event.stopPropagation();
      const { key, code, shiftKey } = event;
      replayOnRow(
        target,
        () =>
          new KeyboardEvent("keydown", {
            key,
            code,
            shiftKey,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
      );
    }
  };
  // Kobalte focuses a hovered row synchronously inside its pointermove handler.
  const point = () => {
    initialIdentity.tree.pointing = true;
    queueMicrotask(() => (initialIdentity.tree.pointing = false));
  };
  // Kobalte's list focus-in moves focus to its focused key, or to the first row without one.
  // Only committed rows reach it, so embedded inputs and newly focused rows keep focus.
  const focusGate = (event: FocusEvent) => {
    const target = event.target;
    if (replayed.has(event)) {
      return;
    }
    if (
      !(target instanceof HTMLElement) ||
      !target.hasAttribute("data-key") ||
      !ownsMenuTarget(overlay, target)
    ) {
      event.stopPropagation();
      return;
    }
    // Kobalte focuses rows with preventScroll and scrolls only its list box, which never
    // overflows here; reveal keyboard focus in the surface scroller. Hover focus stays put.
    if (!initialIdentity.tree.pointing) {
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (!target.hasAttribute("data-highlighted")) {
      event.stopPropagation();
      const { relatedTarget } = event;
      replayOnRow(
        target,
        () => new FocusEvent("focusin", { bubbles: true, composed: true, relatedTarget }),
      );
    }
  };
  // Kobalte's list stays focused while focus remains inside its box, and refocuses its row
  // whenever that row updates. Nested menus, popovers and embedded fields render inside the box
  // here, so focus moving to them leaves the list for Kobalte. The surface restores the event
  // before any consumer handler sees it.
  const leaveList = (event: FocusEvent) => {
    const next = event.relatedTarget;
    if (
      next instanceof HTMLElement &&
      !(next.hasAttribute("data-key") && ownsMenuTarget(overlay, next))
    ) {
      Object.defineProperty(event, "relatedTarget", { configurable: true, value: null });
    }
  };
  // Kobalte calls this before proposing its Escape close; the registry already owns Escape.
  const markEscape = () => {
    initialIdentity.tree.escapeInFlight = true;
    queueMicrotask(() => (initialIdentity.tree.escapeInFlight = false));
  };
  let explicitOpen = false;
  let collapsing = false;
  let hover: { revision: number; handoff: boolean } | undefined;
  const propose = (next: boolean) => {
    const explicit = explicitOpen;
    const collapse = collapsing;
    // Any proposal consumes the armed hover: Kobalte's hover timer can still fire after a
    // click opened the branch, and must not reopen it after a later sibling handoff.
    const armed = hover;
    explicitOpen = collapsing = false;
    hover = undefined;
    const parent = initialIdentity.parent;
    // Root visibility only changes through the overlay owner and its trigger.
    if (!parent || initialIdentity.tree.escapeInFlight) {
      return;
    }
    if (!next) {
      overlay.request(false, collapse ? "return" : "none");
    } else if (explicit) {
      overlay.request(true, "first");
    } else if (armed && armed.revision === parent.revision) {
      // Hover-open moves focus in only when a sibling branch held it.
      overlay.request(true, armed.handoff ? "first" : "none");
    }
  };
  const openKeydown = eventListener([
    "keydown",
    (event: KeyboardEvent) => {
      const forward = direction() === "rtl" ? "ArrowLeft" : "ArrowRight";
      if (props.disabled || event.isComposing || ![forward, "Enter", " "].includes(event.key)) {
        return;
      }
      // Keyboard entry honors data-initial-focus, so the overlay, not Kobalte, opens and focuses.
      event.preventDefault();
      event.stopPropagation();
      if (overlay.open) {
        focusItem("first");
      } else {
        overlay.request(true, "first");
      }
    },
    true,
  ]);
  const SubmenuButton = (attributes: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...attributes} type="button" disabled={props.disabled} />
  );
  const renderEntries = (entries: () => readonly MenuEntry[]): JSX.Element => (
    <For each={entries()} keyed={(entry) => entry.id}>
      {(entry) => {
        const actionable = () => {
          const current = entry();
          return current.kind === "content" || current.kind === "group" ? undefined : current;
        };
        const fallback = () => {
          const content = () => {
            const current = entry();
            return current.kind === "content" ? current.content : undefined;
          };
          const group = () => {
            const current = entry();
            return current.kind === "group" ? current : undefined;
          };
          const groupMount = createMemo<
            { id: string; render?: Extract<MenuEntry, { kind: "group" }>["render"] } | undefined
          >((previous) => {
            const current = group();
            if (!current) {
              return undefined;
            }
            // The keyed group keeps its renderer while its rows and presentation update.
            return previous?.id === current.id
              ? previous
              : { id: current.id, render: current.render };
          });
          return (
            <Show when={groupMount()} keyed fallback={content()}>
              {(mount) => {
                return mount.render ? (
                  mount.render(renderEntries)
                ) : (
                  <div class={group()?.class}>{renderEntries(() => group()?.items ?? [])}</div>
                );
              }}
            </Show>
          );
        };
        return (
          <Show when={actionable()} fallback={fallback()}>
            {(item) => {
              const renderLabel = (content?: () => JSX.Element) => (
                <>
                  <Show when={item().icon}>
                    <span class="oc-menu-item__icon">{item().icon}</span>
                  </Show>
                  <span
                    class={[
                      "oc-menu-item__label",
                      { "oc-menu-item__label--text": content?.() === undefined },
                      item().labelClass,
                    ]}
                  >
                    {content?.() ?? item().label}
                  </span>
                  <Show when={item().details}>
                    <span class="oc-menu-item__details">{item().details}</span>
                  </Show>
                </>
              );
              const Leaf = () => {
                // The keyed leaf retains its renderer; its live bindings carry item changes.
                const initialRenderCustom = untrack(() => item().render);
                const rowRef = rows.ref();
                const focusableDisabled = () =>
                  Boolean(item().disabled && item().focusableWhenDisabled);
                // Kobalte reads these props inside its effects; plain calls keep the compiler
                // from wrapping conditionals in memos created there.
                const blocked = () => Boolean(item().disabled) && !focusableDisabled();
                // Kobalte appends a row without an element (a custom render that rendered
                // nothing) to its collection's end, so wrap and End would land on it. Keep
                // such rows out of navigation until their element exists.
                const [rowElement, setRowElement] = createSignal<HTMLElement | undefined>(
                  undefined,
                  {
                    ownedWrite: true,
                  },
                );
                const navigable = () => !blocked() && Boolean(rowElement());
                const ariaChecked = () =>
                  item().type ? (item().checked ? "true" : "false") : undefined;
                const ariaDisabled = () => (item().disabled ? "true" : undefined);
                const disabledFocusable = () => (focusableDisabled() ? "" : undefined);
                const onClick = (event: MouseEvent) => {
                  if (focusableDisabled()) {
                    event.preventDefault();
                    return;
                  }
                  item().attributes?.onClick?.(event);
                  if (event.defaultPrevented) {
                    return;
                  }
                  if (item().disabled || !overlay.open) {
                    event.preventDefault();
                    return;
                  }
                  const link = event.currentTarget;
                  if (link instanceof HTMLAnchorElement) {
                    if (
                      !shouldHandleNavigationClick(event) ||
                      (link.target !== "" && link.target !== "_self") ||
                      link.hasAttribute("download")
                    ) {
                      return;
                    }
                    event.preventDefault();
                  }
                  activate(item());
                };
                // Hover must not pull focus out of the menu's search or another text field.
                const hoverRow = (event: PointerEvent) => {
                  point();
                  const root = surface.getRootNode();
                  const active =
                    root instanceof Document || root instanceof ShadowRoot
                      ? root.activeElement
                      : null;
                  if (!(active instanceof HTMLElement)) {
                    return;
                  }
                  if (isEditable(active) && surface.contains(active)) {
                    event.preventDefault();
                  } else if (
                    event.pointerType === "mouse" &&
                    !surface.contains(active) &&
                    active.closest('[role="menu"]')?.contains(surface)
                  ) {
                    // Hover inside a descendant highlights without taking keyboard focus from
                    // its ancestor; Kobalte's row focus handler sets the key while unfocused.
                    event.preventDefault();
                    const row = event.currentTarget;
                    if (row instanceof HTMLElement && !row.hasAttribute("data-highlighted")) {
                      row.dispatchEvent(new FocusEvent("focus"));
                    }
                  }
                };
                const renderDefault = (attributes: MenuItemBindings) => {
                  const Item = dynamic(() =>
                    item().href === undefined ? (item().as ?? "button") : "a",
                  );
                  return (
                    <Item
                      {...item().attributes}
                      {...attributes}
                      // Kobalte's roving tabindex lands after the first flush; a row focused
                      // during the opening request (non-button `as`) must already be focusable.
                      tabindex={attributes.tabindex ?? -1}
                      // Kobalte always binds aria-describedby (usually undefined) after the row's own.
                      aria-describedby={
                        attributes["aria-describedby"] ?? item().attributes?.["aria-describedby"]
                      }
                      onContextMenu={(event: MouseEvent) => {
                        item().attributes?.onContextMenu?.(event);
                        if (item().href !== undefined) {
                          event.stopPropagation();
                        }
                      }}
                      type={item().href === undefined && !item().as ? "button" : undefined}
                      href={item().disabled ? undefined : item().href}
                      class={["oc-menu-item", item().class]}
                      value={item().attributes?.value ?? item().id}
                      data-variant={item().variant}
                      disabled={item().href === undefined ? blocked() : undefined}
                    >
                      <Show when={item().type}>
                        <span class="oc-menu-item__check" aria-hidden="true">
                          <Show when={item().checked}>
                            <Icon name="check" />
                          </Show>
                        </span>
                      </Show>
                      {renderLabel(() => item().content)}
                    </Item>
                  );
                };
                // One stable component: Kobalte's polymorphic row must not remount on highlight.
                const Row = (
                  kobalte: Omit<MenuItemBindings, "ref"> & { ref?: JSX.Ref<HTMLElement> },
                ) => {
                  // Custom rows may call the ref themselves; Kobalte passes a ref array.
                  const attributes: MenuItemBindings = merge(kobalte, {
                    ref: (element: HTMLElement) => {
                      const apply = (ref: JSX.Ref<HTMLElement>): void => {
                        if (Array.isArray(ref)) {
                          ref.forEach(apply);
                        } else if (typeof ref === "function") {
                          ref(element);
                        }
                      };
                      setRowElement(element);
                      apply(kobalte.ref);
                    },
                  });
                  return initialRenderCustom
                    ? initialRenderCustom(attributes)
                    : renderDefault(attributes);
                };
                return (
                  <DropdownMenu.Item
                    as={Row}
                    id={`${initialIdentity.id}:${item().id}`}
                    textValue={item().label}
                    closeOnSelect={false}
                    disabled={!navigable()}
                    role={itemRole(item().type)}
                    aria-label={item().label}
                    aria-checked={ariaChecked()}
                    aria-disabled={ariaDisabled()}
                    data-disabled-focusable={disabledFocusable()}
                    data-value={item().id}
                    ref={rowRef}
                    onClick={onClick}
                    onPointerMove={hoverRow}
                  />
                );
              };
              return (
                <Show when={item().children} fallback={<Leaf />}>
                  {(children) => {
                    const childEntries = createMemo(
                      () => {
                        const value = children();
                        return typeof value === "function" ? value() : value;
                      },
                      { lazy: true },
                    );
                    return (
                      <Menu
                        id={`${initialIdentity.id}-${item().id}`}
                        label={item().label}
                        lazy={initialLazy}
                        items={childEntries()}
                        controls={props.controls}
                        placement={childPlacement()}
                        trigger={item().trigger ?? renderLabel()}
                        parent={overlay}
                        root={menuRoot}
                        parentRows={rows}
                        tree={initialIdentity.tree}
                        tabFocusTarget={props.tabFocusTarget}
                        dir={direction()}
                        disabled={item().disabled}
                        triggerClass={item().class}
                        triggerAttributes={{
                          "data-value": item().id,
                          value: item().attributes?.value ?? item().id,
                          "data-shortcut": item().attributes?.["data-shortcut"],
                          "aria-keyshortcuts": item().attributes?.["aria-keyshortcuts"],
                          "aria-disabled": item().attributes?.["aria-disabled"],
                          title: item().attributes?.title,
                        }}
                        onSelect={props.onSelect}
                        onNavigate={props.onNavigate}
                        onBeforeShow={(event) => item().onBeforeShow?.(event)}
                        onEscape={(event) => props.onEscape?.(event) ?? false}
                      >
                        {item().content}
                      </Menu>
                    );
                  }}
                </Show>
              );
            }}
          </Show>
        );
      }}
    </For>
  );
  const body = () => (
    <div class="oc-menu__body" onKeyDown={keys} onFocusIn={focusGate}>
      {props.children}
      {renderEntries(() => props.items)}
    </div>
  );
  // Kobalte's list is a plain box inside the persistent surface: no Portal, no positioner box,
  // and an inert dismissable layer, since the overlay owner already dismisses.
  const list = {
    id: `${initialIdentity.id}:list`,
    role: "none",
    class: "oc-menu__list",
    tabindex: undefined,
    "aria-labelledby": undefined,
    style: { position: "static" },
    onPointerDownOutside: preventDefault,
    onFocusOutside: preventDefault,
    onInteractOutside: preventDefault,
    onEscapeKeyDown: markEscape,
    onFocusOut: leaveList,
    // Every mounted list is a Kobalte layer with a window Escape shortcut, open or not; with a
    // dismiss handler that shortcut prevents every page Escape (native dialog cancel included).
    onDismiss: undefined,
  } as const;
  const content = () =>
    sub ? (
      <PopperContext value={inertPopper}>
        <DropdownMenu.SubContent
          {...list}
          onKeyDown={(event: KeyboardEvent) => {
            collapsing = event.key === (direction() === "rtl" ? "ArrowRight" : "ArrowLeft");
          }}
        >
          {body()}
        </DropdownMenu.SubContent>
      </PopperContext>
    ) : (
      // A root menu's trigger is OpenClaw's own button, so Kobalte's root wraps only the list:
      // a lazy menu creates no Kobalte collection or layer until its body first mounts.
      <DropdownMenu
        open={kobalteOpen()}
        onOpenChange={propose}
        modal={false}
        preventScroll={false}
        forceMount
      >
        <PopperContext value={inertPopper}>
          <DropdownMenu.Content {...list}>{body()}</DropdownMenu.Content>
        </PopperContext>
      </DropdownMenu>
    );
  // Kobalte renders the shell when its children are inserted, which can be after Menu's owner
  // settles (a menu created as JSX and inserted later). Surface setup settles with the shell.
  const SurfaceSetup = () => {
    onSettled(() => overlay.bindSurface(surface));
    onSettled(() =>
      registerMenuShortcuts(
        overlay.surface,
        () => ownRows().map((element) => ({ element, key: element.dataset.shortcut })),
        searchInput,
      ),
    );
    onSettled(() => {
      const disconnectAnchor = anchor.connect();
      let disconnectSpacing: (() => void) | undefined;
      const disconnectControl = control.connect(
        () =>
          props.ref?.({
            overlay,
            open: () => overlay.request(true, "first"),
            close: () => overlay.request(false, "return"),
            focusFirst: () => focusItem("first"),
            itemElements: ownItems,
            itemElement: (id) => ownItems().find((item) => item.dataset.value === id),
          }),
        (open) => {
          disconnectSpacing?.();
          disconnectSpacing = open ? observeMenuSpacing(surface) : undefined;
        },
      );
      return () => {
        disconnectControl();
        disconnectSpacing?.();
        disconnectAnchor();
      };
    });
    return undefined;
  };
  const shell = () => (
    <>
      <control.BodyOwner />
      <div class={props.class} dir={direction()}>
        {sub ? (
          <DropdownMenu.SubTrigger
            as={SubmenuButton}
            {...props.triggerAttributes}
            ref={[
              (node: HTMLButtonElement) => {
                trigger = node;
                overlay.bindTrigger(node);
              },
              triggerRowRef,
              openKeydown,
            ]}
            id={initialIdentity.triggerId}
            textValue={props.label}
            disabled={props.disabled}
            class={["oc-menu-item oc-menu-item--submenu", props.triggerClass]}
            aria-haspopup="menu"
            aria-disabled={props.disabled ? "true" : props.triggerAttributes?.["aria-disabled"]}
            aria-controls={`${initialIdentity.id}:content`}
            aria-expanded={kobalteOpen() ? "true" : "false"}
            aria-label={props.label}
            onClick={() => {
              explicitOpen = true;
              queueMicrotask(() => (explicitOpen = false));
            }}
            onPointerMove={(event: PointerEvent) => {
              point();
              if (event.pointerType === "mouse" && !overlay.open && !hover) {
                hover = {
                  revision: initialIdentity.parent!.revision,
                  handoff: [...initialIdentity.parent!.children].some(
                    (sibling) => sibling !== overlay && sibling.containsFocus(),
                  ),
                };
              }
            }}
            onPointerLeave={() => (hover = undefined)}
          >
            <span class="oc-menu-item__label">{props.trigger ?? props.label}</span>
            <span class="oc-menu-item__submenu-icon" aria-hidden="true">
              <Icon name="chevronRight" />
            </span>
          </DropdownMenu.SubTrigger>
        ) : (
          <button
            {...props.triggerAttributes}
            ref={(node) => {
              trigger = node;
              overlay.bindTrigger(node);
            }}
            type="button"
            id={initialIdentity.triggerId}
            class={["oc-menu-trigger", props.triggerClass]}
            aria-haspopup="menu"
            aria-disabled={props.disabled ? "true" : props.triggerAttributes?.["aria-disabled"]}
            aria-controls={`${initialIdentity.id}:content`}
            aria-expanded={kobalteOpen() ? "true" : "false"}
            aria-label={props.label}
            disabled={props.disabled}
            onPointerDown={(event: PointerEvent) => {
              if (
                props.disabled ||
                event.pointerType === "touch" ||
                event.button === 2 ||
                (event.button === 0 && event.ctrlKey && /^Mac/i.test(navigator.platform))
              ) {
                return;
              }
              // Focus can settle an animated ancestor and move the trigger before pointerup.
              event.preventDefault();
            }}
            onClick={(event: MouseEvent) => {
              if (props.disabled || event.defaultPrevented) {
                return;
              }
              const focus = event.detail === 0 || (props.pointerFocus ?? "menu") !== "trigger";
              if (!focus) {
                focusProgrammatically(trigger, { preventScroll: true });
              }
              overlay.request(!overlay.open, focus ? "first" : "none");
            }}
            onKeyDown={(event: KeyboardEvent) => {
              if (props.disabled || event.defaultPrevented || event.isComposing) {
                return;
              }
              const arrow = event.key === "ArrowDown" || event.key === "ArrowUp";
              if (overlay.open ? arrow : arrow || event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                const intent = event.key === "ArrowUp" ? "last" : "first";
                if (overlay.open) {
                  focusItem(intent);
                } else {
                  overlay.request(true, intent);
                }
              }
            }}
          >
            <span class="oc-menu-item__label">{props.trigger ?? props.label}</span>
          </button>
        )}
        <div
          ref={[
            (node) => {
              surface = node;
            },
            searchKeydown,
          ]}
          id={`${initialIdentity.id}:content`}
          class={["oc-overlay oc-menu", props.panelClass]}
          popover="manual"
          role="menu"
          tabindex={-1}
          aria-label={props.label}
          aria-labelledby={initialIdentity.triggerId}
          dir={direction()}
          onFocusOut={(event: FocusEvent) => {
            if (Object.hasOwn(event, "relatedTarget")) {
              Reflect.deleteProperty(event, "relatedTarget");
            }
          }}
          onOverlay-after-show={(event: Event) => {
            if (event.target === surface) {
              props.onAfterShow?.(event);
            }
          }}
        >
          {initialLazy ? undefined : content()}
        </div>
      </div>
      <SurfaceSetup />
    </>
  );
  return (
    <I18nProvider locale={kobalteLocale(direction())}>
      {sub ? (
        <DropdownMenu.Sub open={kobalteOpen()} onOpenChange={propose}>
          {shell()}
        </DropdownMenu.Sub>
      ) : (
        shell()
      )}
    </I18nProvider>
  );
}
