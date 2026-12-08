import {
  machine,
  connect,
  type Props as MenuProps,
  type Service as MenuService,
  type Api,
} from "@zag-js/menu";
import { isPointInPolygon } from "@zag-js/rect-utils";
import { VanillaMachine } from "@zag-js/vanilla";
import { focusProgrammatically } from "../../lib/programmatic-focus.ts";
import { listen } from "../../lib/reactive/listener.ts";
import type { Overlay } from "../overlay-lifecycle.ts";
import { containsComposed } from "../overlay-registry.ts";
import { focusMenuRow, MENU_FORM_CONTROL_SELECTOR, ownsMenuTarget } from "./menu-form-controls.ts";
import { menuPropNormalizer } from "./menu-runtime-props.ts";

export type MenuRuntime = {
  service: MenuService;
  read(): Api;
  start(): () => void;
  updateInputs(dir: "ltr" | "rtl"): void;
  pointerDelta(x: number): number;
  item(
    api: Api,
    value: string,
    disabled?: boolean,
    type?: "checkbox" | "radio",
    checked?: boolean,
    label?: string,
  ): Record<string, unknown>;
  trigger(
    parentBinding?: MenuRuntime,
    disabled?: boolean,
  ): Record<string, unknown> & {
    onKeyDown(event: KeyboardEvent): void;
    onPointerMove(event: PointerEvent): void;
  };
  content(): Record<string, unknown> & { onKeyDown(event: KeyboardEvent): void };
};

export type MenuNavigationOptions = {
  ids?: MenuProps["ids"];
  pointerFocus?: () => "menu" | "trigger";
};

export function createMenuRuntime(
  overlay: Overlay,
  direction: () => "ltr" | "rtl",
  parent: MenuService | undefined,
  options: MenuNavigationOptions,
  items: (ordered?: boolean) => HTMLElement[],
  notify: () => void,
): MenuRuntime {
  let lastPointerX: number | undefined;
  let lastPointerY: number | undefined;
  let focusFromKeyboard = false;
  const focusItem = (service: MenuService) => {
    if (!overlay.open) {
      return;
    }
    const id = service.computed("highlightedId");
    const rows = items(false);
    const node = id ? rows.find((item) => item.id === id) : undefined;
    const active = service.scope.getActiveElement();
    if (!focusFromKeyboard && active?.matches("input, textarea, select")) {
      return;
    }
    for (const item of rows) {
      const tabIndex = item === node ? 0 : -1;
      if (item.tabIndex !== tabIndex) {
        item.tabIndex = tabIndex;
      }
    }
    if (
      node &&
      focusFromKeyboard &&
      ![...overlay.children].some((child) => child.open && containsComposed(child.surface, active))
    ) {
      focusMenuRow(node);
    }
  };
  // SAFETY: The pinned menu machine defines its complete computed map.
  const computed = machine.computed!;
  const adapted: typeof machine = {
    ...machine,
    // The overlay subscription below owns controlled visibility. Keep the
    // remaining Zag watchers without dispatching each open change twice.
    watch({ track, action, context }) {
      track([() => context.get("isSubmenu")], () => action(["setSubmenuPlacement"]));
      track([() => context.hash("anchorPoint")], () => {
        if (context.get("anchorPoint")) {
          action(["reposition"]);
        }
      });
    },
    computed: {
      ...computed,
      highlightedId(params) {
        const value = params.context.get("highlightedValue");
        // Submenu triggers keep the caller's logical value and their own DOM id.
        return (
          (value == null ? null : items(false).find((item) => item.dataset.value === value)?.id) ??
          computed.highlightedId(params)
        );
      },
    },
    implementations: {
      ...machine.implementations,
      effects: {
        ...machine.implementations?.effects,
        // The native host owns geometry and dismissal, so no Floating UI or duplicate listeners.
        trackPositioning() {},
        trackInteractOutside() {},
        scrollToHighlightedItem() {},
        waitForCloseDelay(params) {
          const wait = () =>
            // SAFETY: the pinned menu effect returns its timer cleanup; Zag's shared type also permits watch effects.
            machine.implementations!.effects!.waitForCloseDelay!(params) as VoidFunction;
          let cancel = wait();
          const keepMoving = () => {
            cancel();
            cancel = wait();
          };
          const doc = params.scope.getDoc();
          // Keep slow diagonal travel alive, then let Zag settle a stopped pointer.
          const stopMoving = listen(doc, "pointermove", keepMoving);
          return () => {
            stopMoving();
            cancel();
          };
        },
      },
      actions: {
        ...machine.implementations?.actions,
        highlightFirstItem(params) {
          // Keep Zag's queued opening focus aligned with the overlay's initial row.
          if (params.event.type !== "HOME") {
            const initial = items().find(
              (item) =>
                item.hasAttribute("data-initial-focus") &&
                !item.matches(":disabled") &&
                item.getAttribute("aria-disabled") !== "true",
            );
            if (initial) {
              params.context.set("highlightedValue", initial.getAttribute("data-value"));
              return;
            }
          }
          machine.implementations?.actions?.highlightFirstItem?.(params);
        },
        reposition() {},
        focusTrigger() {},
        focusMenu() {},
        focusParentMenu() {},
        // The overlay owns sibling admission without moving focus during pointer travel.
        closeSiblingMenus() {},
        setIntentPolygon(params) {
          const trigger = overlay.trigger;
          if (!trigger) {
            return;
          }
          // Geometry reads serve pointer intent only; CSS owns every placement write.
          const box = overlay.surface.getBoundingClientRect();
          const anchor = trigger.getBoundingClientRect();
          params.context.set("currentPlacement", box.x < anchor.x ? "left-start" : "right-start");
          machine.implementations?.actions?.setIntentPolygon?.(params);
        },
      },
    },
  };
  const props: MenuProps = {
    id: overlay.id,
    ids: options.ids,
    getRootNode: () => {
      // The connector reads initial props before the DOM refs are bound.
      const surface = overlay.surface;
      const root = surface?.getRootNode();
      return root instanceof ShadowRoot ? root : (surface?.ownerDocument ?? document);
    },
    dir: "ltr",
    open: false,
    loopFocus: true,
    closeOnSelect: false,
    "aria-label": overlay.id,
    onOpenChange({ open }) {
      // Keyboard entry must focus a submenu that pointer hover already opened.
      if (open && overlay.open && focusFromKeyboard) {
        focusItem(service.service);
      }
      const restore = !open && containsComposed(overlay.surface, service.scope.getActiveElement());
      // A retired sibling can still own focus through its return trigger.
      const handoff =
        open &&
        [...(overlay.parent?.children ?? [])].some(
          (sibling) => sibling !== overlay && sibling.containsFocus(),
        );
      if (
        !overlay.request(
          open,
          open && (focusFromKeyboard || handoff) ? "first" : restore ? "return" : "none",
        )
      ) {
        service.send({ type: overlay.open ? "CONTROLLED.OPEN" : "CONTROLLED.CLOSE" });
      }
    },
    // Zag's default link click is not cancelable; native click keeps selection vetoable.
    navigate: ({ node }) => queueMicrotask(() => node.click()),
  };
  // Keep one current input snapshot. Vanilla updateProps retains every prior
  // source, making each subsequent prop read replay the whole update history.
  const service = new VanillaMachine(adapted, () => props);
  const read = () => connect(service.service, menuPropNormalizer);
  const start = () => {
    props.dir = direction();
    // Machine transitions move roving focus synchronously; markup follows through the revision.
    const unsubscribe = service.subscribe((state) => {
      notify();
      focusItem(state);
    });
    const syncOpen = (open: boolean) => {
      props.dir = direction();
      props.open = open;
      // Deliver the same controlled transition as the menu open-prop watcher,
      // preserving the event that selected keyboard opening/closing behavior.
      service.send({
        type: open ? "CONTROLLED.OPEN" : "CONTROLLED.CLOSE",
        previousEvent: service.service.event,
      });
    };
    const stopOpen = overlay.subscribe(syncOpen);
    service.start();
    syncOpen(overlay.open);
    if (parent) {
      read().setParent(parent);
      connect(parent, menuPropNormalizer).setChild(service.service);
    }
    return () => {
      unsubscribe();
      stopOpen();
      service.stop();
      clearTimeout(service.service.refs.get("typeaheadState").timer);
      if (parent) {
        const children = { ...parent.refs.get("children") };
        delete children[overlay.id];
        parent.refs.set("children", children);
      }
    };
  };
  const updateInputs = (dir: "ltr" | "rtl") => {
    if (props.dir !== dir) {
      props.dir = dir;
      notify();
    }
  };
  // Embedded form-control buttons move into the rows; ArrowDown/ArrowUp only.
  const keydown = (event: KeyboardEvent, button: HTMLButtonElement) => {
    if (!overlay.open) {
      return;
    }
    const fromButton = !button.closest('[role^="menuitem"]');
    const down = event.key === "ArrowDown";
    focusFromKeyboard = true;
    service.send({ type: fromButton ? (down ? "HOME" : "END") : down ? "ARROW_DOWN" : "ARROW_UP" });
    event.preventDefault();
    event.stopPropagation();
  };
  return {
    service: service.service,
    read,
    start,
    updateInputs,
    pointerDelta(x) {
      const delta = lastPointerX === undefined ? 0 : x - lastPointerX;
      lastPointerX = x;
      return delta;
    },
    item(
      api: Api,
      value: string,
      disabled = false,
      type?: "checkbox" | "radio",
      checked = false,
      label = value,
    ) {
      const result = type
        ? api.getOptionItemProps({
            value,
            valueText: label,
            type,
            checked,
            disabled,
            closeOnSelect: false,
          })
        : api.getItemProps({ value, valueText: label, disabled, closeOnSelect: false });
      return {
        ...result,
        onPointerMove: (event: PointerEvent) => {
          // WebKit can report zero movement offsets for a real mouse move.
          if (event.clientX === lastPointerX && event.clientY === lastPointerY) {
            return;
          }
          focusFromKeyboard = false;
          result.onPointerMove?.(event);
        },
        tabIndex: api.highlightedValue === value ? 0 : -1,
      };
    },
    trigger(parentBinding?: MenuRuntime, disabled = false) {
      const api = read();
      const result = parentBinding
        ? parentBinding.read().getTriggerItemProps(api)
        : api.getTriggerProps();
      return {
        ...result,
        "aria-disabled": disabled ? "true" : undefined,
        "data-disabled": disabled ? "" : undefined,
        onClick: (event: MouseEvent) => {
          if (disabled) {
            return;
          }
          focusFromKeyboard = event.detail === 0 || options.pointerFocus?.() !== "trigger";
          if (!focusFromKeyboard && overlay.trigger) {
            focusProgrammatically(overlay.trigger, { preventScroll: true });
          }
          if (parentBinding && !event.defaultPrevented) {
            // Zag ignores TRIGGER_CLICK while its submenu hover delay is pending.
            api.setOpen(true);
          } else {
            result.onClick?.(event);
          }
        },
        onKeyDown: (e: KeyboardEvent) => {
          if (disabled || e.key === "Escape") {
            return;
          }
          if (parentBinding && ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
            return;
          }
          focusFromKeyboard = true;
          result.onKeyDown?.(e);
        },
        onPointerMove: (event: PointerEvent) => {
          const trigger = overlay.trigger;
          if (disabled || !parentBinding || !trigger || event.pointerType !== "mouse") {
            return;
          }
          focusFromKeyboard = false;
          const target = event.currentTarget;
          const point = { x: event.clientX, y: event.clientY };
          const deltaX = parentBinding.pointerDelta(point.x);
          const protectedTravel =
            parent &&
            Object.values(parent.refs.get("children")).some((child) => {
              const polygon = child.context.get("intentPolygon");
              return (
                child.scope.id !== overlay.id &&
                child.state.hasTag("open") &&
                (child.context.get("currentPlacement")?.startsWith("left")
                  ? deltaX < 0
                  : deltaX > 0) &&
                polygon &&
                isPointInPolygon(polygon, point)
              );
            });
          // A leave can lock the parent before the child's document tracker is installed.
          // A sibling's first move must release that stale lock unless its point is protected.
          if (parent && !protectedTravel) {
            parent.refs.set("pointerRoutingLocked", false);
            parent.context.set("pointerRoutingMode", "interactive");
          }
          const item = parentBinding.read().getItemProps({ value: trigger.id });
          item.onPointerMove?.(event);
          // Parent highlighting stays corridor-protected; the child owns its hover delay.
          queueMicrotask(() => {
            service.send({ type: "TRIGGER_POINTERMOVE", target, point });
          });
        },
      };
    },
    content() {
      const result = read().getContentProps();
      const {
        hidden: _hidden,
        tabIndex: _tabIndex,
        style: _style,
        "aria-activedescendant": _active,
        ...rest
      } = result;
      return {
        ...rest,
        tabIndex: -1,
        onPointerMove: (event: PointerEvent) => {
          lastPointerX = event.clientX;
          lastPointerY = event.clientY;
        },
        onKeyDown: (e: KeyboardEvent) => {
          const target = e.target;
          if (
            e.defaultPrevented ||
            e.isComposing ||
            !(target instanceof HTMLElement) ||
            !ownsMenuTarget(overlay, target)
          ) {
            return;
          }
          if (e.key === "Escape") {
            // A child can keep focus on its parent trigger; the registry owns deepest Escape.
            if (![...overlay.children].some((child) => child.open)) {
              overlay.keydown(e);
            }
            return;
          }
          if (
            target.matches("input[data-search]") &&
            (e.key === "ArrowDown" || e.key === "Enter")
          ) {
            const first = items().find(
              (item) =>
                !item.matches(":disabled") &&
                item.getAttribute("aria-disabled") !== "true" &&
                Boolean(target.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING),
            );
            e.preventDefault();
            first?.focus({ preventScroll: true });
            return;
          }
          if (
            target instanceof HTMLButtonElement &&
            target.matches(MENU_FORM_CONTROL_SELECTOR) &&
            (e.key === "ArrowDown" || e.key === "ArrowUp")
          ) {
            keydown(e, target);
            return;
          }
          if (e.key === "Tab" || target.matches(MENU_FORM_CONTROL_SELECTOR)) {
            return;
          }
          focusFromKeyboard = true;
          const value = target.dataset.value;
          if (value && value !== read().highlightedValue) {
            read().setHighlightedValue(value);
          }
          result.onKeyDown?.(e);
          // End/Home can keep the same highlight after the user scrolls it out of view.
          focusItem(service.service);
        },
      };
    },
  };
}
