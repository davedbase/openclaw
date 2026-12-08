// Root scripts that drive ui/vite.config.ts import Vite from here so they load
// the ui package's Vite (the Vite+ core the config targets), not the root `vite`.
export { build, createServer, type HMRPayload, type Plugin } from "vite";
