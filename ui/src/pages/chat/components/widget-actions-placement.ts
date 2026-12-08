import { createEffect, createMemo, onSettled, untrack, useContext } from "solid-js";
import { cancelLayout, scheduleLayout } from "../../../lib/layout-frame.ts";
import { createSettledTargets, observeResize } from "../../../lib/reactive/observers.ts";
import { ContentPresentation } from "../../../lib/solid/presentation.ts";

export function widgetActionsPlacementRef(enabled: () => boolean) {
  const presented = useContext(ContentPresentation);
  const active = createMemo(() => presented() && enabled());
  let element!: HTMLElement;
  const targets = createSettledTargets(() => {
    if (!active()) {
      return [];
    }
    const thread = element.closest<HTMLElement>(".chat-thread");
    return thread ? [element, thread] : [];
  });
  // Keep observation stable through content updates; only geometry needs a new frame.
  const place = () =>
    scheduleLayout(element, () => {
      const [target, thread] = untrack(targets);
      if (!target || !thread) {
        return undefined;
      }
      const clipRight =
        thread.getBoundingClientRect().left + thread.clientLeft + thread.clientWidth;
      const above = clipRight - target.getBoundingClientRect().right < 40;
      return () => element.toggleAttribute("data-widget-actions-above", above);
    });
  createEffect(targets, (current) => (current.length ? observeResize(current, place) : undefined));
  onSettled(() => () => cancelLayout(element));
  return (next: HTMLDivElement) => {
    element = next;
  };
}
