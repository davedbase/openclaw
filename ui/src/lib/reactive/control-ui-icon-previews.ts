import { createSubRoot } from "@solid-primitives/rootless";
import { controlUiIconPreviews } from "../../app/control-ui-environment-presentation.runtime.ts";
import { projectOwner } from "./projection.ts";

export const controlUiIconPreviewsProjection = createSubRoot(
  () => projectOwner(controlUiIconPreviews, (owner) => owner.read(), Object.is).read,
  null,
);
