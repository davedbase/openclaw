import type { RouteLocation } from "@openclaw/uirouter";
import { createMutationObserver } from "@solid-primitives/mutation-observer";
import { makeTimer } from "@solid-primitives/timer";
import { createMemo, onSettled } from "solid-js";
import {
  findControlUiSetting,
  type ControlUiSettingId,
} from "../../../../src/shared/control-ui-settings/index.ts";
import { sameRouteLocation } from "../../app-route-paths.ts";
import type { ApplicationContext } from "../../app/context-types.ts";
import { createPendingSettingsTarget } from "../settings-target-arrival.ts";
import { useOptionalApplication } from "./context.ts";
import { projectOwner } from "./projection.ts";

const TARGET_WAIT_MS = 10_000;

function decodeTarget(hash: string): string | null {
  try {
    return decodeURIComponent(hash.slice(1)) || null;
  } catch {
    return null;
  }
}

export function createSettingsTargetId(): () => string | null {
  const context = useOptionalApplication();
  return context
    ? projectOwner(
        context.router,
        (router) => decodeTarget(router.getState().location.hash),
        Object.is,
      ).read
    : () => null;
}

export function SettingsTargetArrival(props: {
  router: ApplicationContext["router"];
  host: () => HTMLElement | undefined;
}): null {
  let pending: ReturnType<typeof createPendingSettingsTarget> | undefined;
  // Rows that depend on Gateway reads render after the route does.
  const [observe, observer] = createMutationObserver([], () => pending?.commit());
  onSettled(() => {
    const root = props.host();
    if (!root) {
      return () => {};
    }
    const target = createPendingSettingsTarget(() => root);
    pending = target;
    let stopTimer: (() => void) | undefined;
    let previous: RouteLocation | undefined;
    const follow = () => {
      const next = props.router.getState().location;
      if (sameRouteLocation(next, previous)) {
        return;
      }
      previous = next;
      observer.stop();
      stopTimer?.();
      const targetId = decodeTarget(next.hash);
      target.request(targetId);
      if (targetId) {
        target.commit();
        observe(root, { childList: true, subtree: true, attributeFilter: ["id"] });
        stopTimer = makeTimer(
          () => {
            observer.stop();
            target.stopWaiting();
          },
          TARGET_WAIT_MS,
          setTimeout,
        );
      }
    };
    follow();
    const stopRoute = props.router.subscribe(follow);
    return () => {
      stopRoute();
      observer.stop();
      stopTimer?.();
      pending = undefined;
      target.dispose();
    };
  });
  return null;
}

export function createSettingsTargetReveal(disclosure: ControlUiSettingId): () => boolean {
  const target = createSettingsTargetId();
  return createMemo(() => {
    const id = target();
    for (let place = id ? findControlUiSetting(id) : undefined; place?.entry.within;) {
      if (place.entry.within === disclosure) {
        return true;
      }
      place = findControlUiSetting(place.entry.within);
    }
    return false;
  });
}
