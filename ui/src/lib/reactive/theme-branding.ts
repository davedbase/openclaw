import { createSubRoot } from "@solid-primitives/rootless";
import { currentThemeBranding, subscribeThemeBranding } from "../../app/theme-branding.ts";
import { projectSource } from "./projection.ts";

// The branding module owns one publication stream, shared across every rendered surface.
export const themeBrandingProjection = createSubRoot(() => {
  const shared = projectSource(null, {
    read: currentThemeBranding,
    subscribe: (_source, notify) => subscribeThemeBranding(notify),
    equality: Object.is,
  });
  return { read: shared.read, revision: shared.revision };
}, null);
