import { createMediaQuery } from "@solid-primitives/media";

const USAGE_PHONE_QUERY = "(max-width: 640px)";

export function createUsagePhoneLayout() {
  return createMediaQuery(USAGE_PHONE_QUERY);
}
