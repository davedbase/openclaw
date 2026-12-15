import { createMediaQuery } from "@solid-primitives/media";

const PHONE_SHEET_QUERY =
  "(max-width: 640px), (max-width: 932px) and (max-height: 500px) and (orientation: landscape)";

export function createPhoneSheetLayout() {
  return createMediaQuery(PHONE_SHEET_QUERY);
}
