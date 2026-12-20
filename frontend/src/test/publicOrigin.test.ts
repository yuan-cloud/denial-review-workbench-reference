// @vitest-environment node
import { expect, it, vi } from "vitest";
import { build } from "vite";
import { publicBuildGuard } from "../../check-public-build";
import case001 from "../../../data/cases/case-001/meta.json?raw";
import case002 from "../../../data/cases/case-002/meta.json?raw";
import case003 from "../../../data/cases/case-003/meta.json?raw";
import savedSample from "../../../data/cases/case-002/saved_demo_run.json?raw";

const { JSDOM } = await vi.importActual<{
  JSDOM: new (html: string, options: { url: string; runScripts: "outside-only" }) => {
    window: Window & typeof globalThis;
  };
}>("jsdom");

it("loads the guarded public bundle and case 002 from the page's own origin", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VITE_API_BASE", "/");
  vi.stubEnv("VITE_OPERATOR_UI", undefined);
  try {
    const result = await build({
      mode: "production",
      plugins: [publicBuildGuard()],
      build: { write: false },
      logLevel: "silent",
    });
    if (Array.isArray(result) || !("output" in result)) throw new Error("Expected one build output");
    const page = result.output.find(output => output.type === "asset" && output.fileName === "index.html");
    const entry = result.output.find(output => output.type === "chunk" && output.isEntry);
    if (!page || page.type !== "asset" || typeof page.source !== "string" ||
        !entry || entry.type !== "chunk") throw new Error("Missing compiled public page or entry");
    expect(entry.imports).toEqual([]);
    expect(entry.dynamicImports).toEqual([]);

    const origin = "https://preview.example.test";
    const dom = new JSDOM(page.source, { url: origin, runScripts: "outside-only" });
    const requests: string[] = [];
    try {
      const { document } = dom.window;
      const scripts = document.querySelectorAll('script[type="module"][src]');
      expect(scripts).toHaveLength(1);
      expect(scripts[0].getAttribute("src")).toBe(`/${entry.fileName}`);
      dom.window.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), dom.window.location.href);
        requests.push(url.href);
        if (url.origin !== origin || (init?.method ?? "GET") !== "GET" || url.search) {
          throw new Error(`Unexpected public request: ${url.href}`);
        }
        const body = url.pathname === "/cases"
          ? JSON.stringify([case001, case002, case003].map(value => JSON.parse(value)))
          : url.pathname === "/demo-fallback/case-002" ? savedSample : undefined;
        if (body === undefined) throw new Error(`Unexpected public path: ${url.pathname}`);
        return new Response(body, { headers: { "Content-Type": "application/json" } });
      });

      dom.window.eval(entry.code);
      await vi.waitFor(() => expect(requests).toEqual([`${origin}/cases`]));
      await vi.waitFor(() => expect(document.body.textContent).toContain("3 cases listed."));
      for (const caseId of ["001", "002", "003"]) {
        expect(document.querySelector(`button[aria-label="Explore sample for case-${caseId}"]`)).not.toBeNull();
      }
      document.querySelector<HTMLButtonElement>('button[aria-label="Explore sample for case-002"]')!.click();
      await vi.waitFor(() => expect(requests).toEqual([`${origin}/cases`, `${origin}/demo-fallback/case-002`]));
      await vi.waitFor(() => expect(document.body.textContent).toContain("Supporting documentation reported missing"));
      expect(requests).toEqual([`${origin}/cases`, `${origin}/demo-fallback/case-002`]);
    } finally {
      dom.window.close();
    }
  } finally {
    vi.unstubAllEnvs();
  }
}, 30_000);
