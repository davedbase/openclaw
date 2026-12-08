import { createRequire } from "node:module";
import path from "node:path";
import solid from "@solidjs/vite-plugin";
import type { FilterPattern, Plugin } from "vite";
import type { ViteUserConfig } from "vitest/config";

const require = createRequire(import.meta.url);
// Kobalte ships Solid JSX under its "solid" export condition; compile it with our runtime.
const kobalteSolidSource = /[\\/]node_modules[\\/]@kobalte[\\/]core[\\/]dist[\\/].+\.jsx$/u;

export function controlUiSolidPlugin(include: FilterPattern = /\.[jt]sx$/u): Plugin[] {
  let testMode = false;
  return [
    ...solid({
      include: [include ?? [], kobalteSolidSource].flat(),
      // Skip automatic page-wide Chrome performance tracks; keep Solid's dev runtime.
      performanceTracks: false,
    }),
    {
      name: "openclaw:solid-test-runtime",
      enforce: "post",
      apply(config, env) {
        return env.command === "serve" && env.mode === "test" && config.test !== undefined;
      },
      config(_config, env): ViteUserConfig | undefined {
        testMode = env.mode === "test";
        if (!testMode) {
          return undefined;
        }
        return {
          resolve: {
            alias: [
              {
                find: /^solid-js$/u,
                replacement: path.join(path.dirname(require.resolve("solid-js")), "solid.dev.js"),
              },
              {
                find: /^@solidjs\/web$/u,
                replacement: path.join(path.dirname(require.resolve("@solidjs/web")), "web.dev.js"),
              },
            ],
          },
          test: {
            server: {
              deps: {
                // Native imports and optimized browser imports must share one owner graph.
                inline: [
                  "solid-js",
                  "@solidjs/signals",
                  "@solidjs/web",
                  "@solidjs/testing-library",
                  // Primitives and Kobalte import solid-js; inline them onto the same test runtime.
                  "@solid-primitives",
                  "@kobalte",
                ],
              },
            },
          },
        };
      },
      configEnvironment(name, config) {
        if (testMode && (name === "ssr" || config.consumer === "server") && config.resolve) {
          // Node-pragmas share this server; only Solid should use its browser runtime.
          config.resolve.conditions = config.resolve.conditions?.filter(
            (condition) => condition !== "browser",
          );
          config.resolve.externalConditions = config.resolve.externalConditions?.filter(
            (condition) => condition !== "browser",
          );
        }
      },
    },
  ];
}
