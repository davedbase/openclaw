import { makePausableTimer } from "@solid-primitives/timer";
import { createMemo, createSignal, onCleanup } from "solid-js";
import { CONTROL_UI_BUILD_INFO } from "../../build-info.ts";
import { SettingsPageHeader } from "../../components/solid/settings-ui.tsx";
import { SettingsWorkspace } from "../../components/solid/settings-workspace.tsx";
import { projectGateway } from "../../lib/reactive/application.ts";
import { useApplication } from "../../lib/reactive/context.ts";
import { t } from "../../lib/reactive/i18n.ts";
import { AboutView } from "./view.tsx";

declare module "@solidjs/web" {
  namespace JSX {
    interface IntrinsicElements {
      "openclaw-about-page": HTMLAttributes<HTMLElement>;
    }
  }
}

// Mirrors about-clawd-wave so the next poke can replay the settled animation.
const CLAWD_WAVE_MS = 1400;

export function AboutPage() {
  const context = useApplication();
  const gateway = createMemo(() => projectGateway(context.gateway));
  const [clawdWaving, setClawdWaving] = createSignal(false);
  const waveReset = makePausableTimer(() => setClawdWaving(false), CLAWD_WAVE_MS);
  onCleanup(waveReset.stop);

  function pokeClawd() {
    if (clawdWaving()) {
      return;
    }
    setClawdWaving(true);
    waveReset.start();
  }

  // The connected Gateway reports its own startup-bound identity; never infer it from this UI build.
  const gatewayBuild = createMemo(() => {
    const server = gateway().read().snapshot.hello?.server;
    return {
      version: server?.version?.trim() || null,
      commit: server?.commit ?? null,
      builtAt: server?.builtAt ?? null,
    };
  });

  return (
    <openclaw-about-page>
      <SettingsPageHeader title={t("tabs.about")} />
      <SettingsWorkspace>
        <AboutView
          buildInfo={CONTROL_UI_BUILD_INFO}
          gateway={gatewayBuild()}
          clawdWaving={clawdWaving()}
          onPokeClawd={pokeClawd}
        />
      </SettingsWorkspace>
    </openclaw-about-page>
  );
}
