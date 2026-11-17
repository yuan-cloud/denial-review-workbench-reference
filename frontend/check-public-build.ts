import { build, type Plugin } from "vite";

// Only these runtime fields are used; no Node type dependency is required.
declare const process: { env: Record<string, string | undefined>; argv: string[] };

export function checkPublicBuildArgs(args: string[]): void {
  if (args.length) throw new Error("build:public does not accept command-line arguments.");
}

export function publicBuildGuard(): Plugin {
  return {
    name: "public-build-guard",
    enforce: "post",
    configResolved(config) {
      if (config.mode !== "production" || process.env.NODE_ENV !== "production") {
        throw new Error("Public builds require production mode and NODE_ENV=production.");
      }
      if (Object.prototype.hasOwnProperty.call(config.env, "VITE_OPERATOR_UI")) {
        throw new Error("Public builds require VITE_OPERATOR_UI to be absent, including from env files.");
      }
      if (config.env.VITE_API_BASE !== "https://workbench.yuanliu.dev") {
        throw new Error("Public builds require VITE_API_BASE=https://workbench.yuanliu.dev exactly.");
      }
    },
  };
}

if ((import.meta as ImportMeta & { main?: boolean }).main) {
  checkPublicBuildArgs(process.argv.slice(2));
  await build({ mode: "production", plugins: [publicBuildGuard()] });
}
