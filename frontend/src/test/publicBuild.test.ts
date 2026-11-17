// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveConfig } from "vite";
import { checkPublicBuildArgs, publicBuildGuard } from "../../check-public-build";

declare const process: { env: Record<string, string | undefined> };
const { mkdtempSync, writeFileSync } = await vi.importActual<{
  mkdtempSync(prefix: string): string;
  writeFileSync(path: string, content: string): void;
}>("node:fs");
const { tmpdir } = await vi.importActual<{ tmpdir(): string }>("node:os");
const { join } = await vi.importActual<{ join(...paths: string[]): string }>("node:path");

let savedEnv: Record<string, string | undefined>;
let root: string;
beforeEach(() => {
  savedEnv = { ...process.env };
  delete process.env.VITE_OPERATOR_UI;
  delete process.env.VITE_API_BASE;
  delete process.env.VITE_USER_NODE_ENV;
  process.env.NODE_ENV = "production";
  root = mkdtempSync(join(tmpdir(), "drw-public-build-"));
});
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
  Object.assign(process.env, savedEnv);
});

const approvedBase = "https://workbench.yuanliu.dev";
const resolve = (mode = "production") => resolveConfig({
  root, configFile: false, mode, plugins: [publicBuildGuard()], logLevel: "silent",
}, "build", "production", "production");

describe("public build guard", () => {
  it("accepts only the resolved production configuration with an absent flag", async () => {
    writeFileSync(join(root, ".env.production"), `VITE_API_BASE=${approvedBase}\n`);
    const config = await resolve();
    expect(config.env.VITE_API_BASE).toBe(approvedBase);
    expect(config.env).not.toHaveProperty("VITE_OPERATOR_UI");
    expect(config.mode).toBe("production");
  });

  it.each(["", "false", "0", "TRUE", "1", "true", " true "])("rejects env-file flag %j, including empty", async (flag) => {
    writeFileSync(join(root, ".env.production"), `VITE_API_BASE=${approvedBase}\nVITE_OPERATOR_UI="${flag}"\n`);
    await expect(resolve()).rejects.toThrow("VITE_OPERATOR_UI to be absent");
  });

  it.each([".env", ".env.local", ".env.production.local"])("rejects a flag in %s", async (file) => {
    process.env.VITE_API_BASE = approvedBase;
    writeFileSync(join(root, file), 'VITE_OPERATOR_UI=""\n');
    await expect(resolve()).rejects.toThrow("VITE_OPERATOR_UI to be absent");
  });

  it.each([undefined, "", "http://localhost:8000", "https://example.test", `${approvedBase}/`, `${approvedBase}/api`, `${approvedBase}?sample=1`, ` ${approvedBase}`, `${approvedBase} `])("rejects shell API base %j without normalizing", async (base) => {
    if (base !== undefined) process.env.VITE_API_BASE = base;
    await expect(resolve()).rejects.toThrow("VITE_API_BASE=");
  });

  it.each(["", "https://example.test", ` ${approvedBase}`, `${approvedBase} `, `${approvedBase}/`, `${approvedBase}/api`, `${approvedBase}?sample=1`])("rejects env-file API base %j", async (base) => {
    writeFileSync(join(root, ".env.production"), `VITE_API_BASE="${base}"\n`);
    await expect(resolve()).rejects.toThrow("VITE_API_BASE=");
  });

  it("uses the shell API base over the file value", async () => {
    process.env.VITE_API_BASE = approvedBase;
    writeFileSync(join(root, ".env.production"), "VITE_API_BASE=https://example.test\n");
    expect((await resolve()).env.VITE_API_BASE).toBe(approvedBase);
  });

  it("rejects a wrong shell base despite an approved file value", async () => {
    process.env.VITE_API_BASE = "https://example.test";
    writeFileSync(join(root, ".env.production"), `VITE_API_BASE=${approvedBase}\n`);
    await expect(resolve()).rejects.toThrow("VITE_API_BASE=");
  });

  it.each(["", "false", "true"])("rejects shell flag %j overriding an env-file flag", async (flag) => {
    process.env.VITE_API_BASE = approvedBase;
    process.env.VITE_OPERATOR_UI = flag;
    writeFileSync(join(root, ".env.production"), "VITE_OPERATOR_UI=true\n");
    await expect(resolve()).rejects.toThrow("VITE_OPERATOR_UI to be absent");
  });

  it("rejects nonproduction resolved mode", async () => {
    process.env.VITE_API_BASE = approvedBase;
    await expect(resolve("development")).rejects.toThrow("production mode and NODE_ENV");
  });

  it.each(["development", "test"])("rejects NODE_ENV=%s", async (value) => {
    process.env.VITE_API_BASE = approvedBase;
    process.env.NODE_ENV = value;
    await expect(resolve()).rejects.toThrow("production mode and NODE_ENV");
  });

  it("rejects unexpected command-line arguments", () => {
    expect(() => checkPublicBuildArgs([])).not.toThrow();
    for (const args of [["--mode", "development"], ["--outDir", "other"], ["--help"]]) {
      expect(() => checkPublicBuildArgs(args)).toThrow("does not accept command-line arguments");
    }
  });
});
