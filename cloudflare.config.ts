import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "img-alt-api",
    compatibilityDate: "2026-09-01",
    entrypoint: "main.js",
    domains: ["img-alt.phanpy.social"],
    workersDev: true,
    observability: {
      enabled: true,
    },
    env: {
      OPENAI_API_KEY: bindings.secret(),
    },
  },
});
