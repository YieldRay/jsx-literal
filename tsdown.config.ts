import { defineConfig } from "tsdown";
import type { UserConfig } from "tsdown";

const config: UserConfig[] = defineConfig(
  ["development", "production"].map((nodeEnv): UserConfig => ({
    name: nodeEnv,
    entry: { index: "src/index.ts" },
    outDir: `dist/${nodeEnv === "production" ? "prod" : "dev"}`,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
    deps: { neverBundle: true },
    dts: { sourcemap: nodeEnv !== "production" },
    sourcemap: nodeEnv !== "production",
    minify: nodeEnv === "production" ? true : "dce-only",
    clean: true,
  })),
);

export default config;
