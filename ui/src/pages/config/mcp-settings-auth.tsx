import type { McpAuthStatusResult } from "@openclaw/gateway-protocol";
import { resolveTimerTimeoutMs } from "@openclaw/normalization-core/number-coercion";
import { makePausableTimer } from "@solid-primitives/timer";
import { createMemo, Errored, Loading, onCleanup } from "solid-js";
import type { ApplicationContext } from "../../app/context-types.ts";
import { hasOperatorReadAccess } from "../../app/operator-access.ts";
import { InlineAlert } from "../../components/solid/inline-alert.tsx";
import { RetryAction } from "../../components/solid/settings-ui.tsx";
import { formatUiError } from "../../lib/format-error.ts";
import { useVisiblePoll } from "../../lib/reactive/visible-poll.ts";
import { createSettingsStatus } from "./settings-status.ts";

export function createMcpSettingsAuth(context: ApplicationContext) {
  const expiry = makePausableTimer(() => auth.refresh(), 0);
  onCleanup(expiry.stop);
  const auth = createSettingsStatus<McpAuthStatusResult>(context, {
    method: "mcp.authStatus",
    access: hasOperatorReadAccess,
    configHash: "appliedConfigHash",
    onConnectionChange: () => expiry.stop(),
    onStatus: ({ recheckAfterMs }) => {
      expiry.stop();
      if (recheckAfterMs !== undefined) {
        expiry.setDelay(resolveTimerTimeoutMs(recheckAfterMs, 1));
        expiry.start();
      }
    },
  });
  const grants = createMemo(() => {
    const current = auth.result();
    return auth.client() &&
      !auth.configProjection.read().state.configNeedsApply &&
      current?.isCurrent()
      ? new Map(
          current.status.servers.map(({ serverName, state }) => [
            serverName,
            state === "authorized",
          ]),
        )
      : undefined;
  });
  useVisiblePoll(
    15_000,
    () => {
      if (!auth.pending()) {
        auth.refresh();
      }
    },
    { enabled: () => Array.from(grants()?.values() ?? []).includes(true) },
  );
  function ReadError() {
    return (
      <Errored
        fallback={(error, reset) => (
          <InlineAlert
            tone="danger"
            action={
              <RetryAction
                type="button"
                onRetry={() => {
                  auth.refresh();
                  reset();
                }}
              />
            }
          >
            {formatUiError(error())}
          </InlineAlert>
        )}
      >
        <Loading on={auth.requestKey()}>{auth.read() && undefined}</Loading>
      </Errored>
    );
  }
  return { ...auth, signedIn: (name: string) => grants()?.get(name), ReadError };
}
