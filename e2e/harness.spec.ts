import { test, expect } from "@playwright/test";

test("provider-free GET smoke loads all three cases", async ({ page, context }, testInfo) => {
  const frontendOrigin = new URL(testInfo.project.use.baseURL!).origin;
  const backendOrigin = testInfo.config.metadata.backendOrigin as string;
  const allowedOrigins = new Set([frontendOrigin, backendOrigin]);
  for (const origin of allowedOrigins) {
    const url = new URL(origin);
    expect(url.protocol).toBe("http:");
    expect(url.hostname).toBe("127.0.0.1");
    expect(url.origin).toBe(origin);
  }
  const violations: string[] = [];
  // Context routing covers every page; service workers are blocked in config.
  // This observes browser traffic only. Backend isolation and GET-only behavior
  // are separate requirements; the synthetic-data manifest must also stay fixed.
  await context.route("**/*", async (route) => {
    const request = route.request();
    const allowedMethod = ["GET", "HEAD"].includes(request.method());
    const allowedOrigin = allowedOrigins.has(new URL(request.url()).origin);
    const url = new URL(request.url());
    const allowedBackend = url.origin !== backendOrigin || (
      request.method() === "GET" &&
      ["/cases", "/demo-fallback/case-002"].includes(url.pathname) &&
      url.search === ""
    );
    if (!allowedMethod || !allowedOrigin || !allowedBackend) {
      violations.push(`${request.method()} ${request.url()}`);
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  await context.routeWebSocket("**/*", (socket) => {
    violations.push(`WebSocket ${socket.url()}`);
    socket.close();
  });
  try {
    const casesResponse = page.waitForResponse((response) =>
      response.url() === `${backendOrigin}/cases` &&
      response.request().method() === "GET"
    );
    await page.goto("/");
    const response = await casesResponse;
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual(expect.arrayContaining([
      expect.objectContaining({ case_id: "case-001" }),
      expect.objectContaining({ case_id: "case-002" }),
      expect.objectContaining({ case_id: "case-003" }),
    ]));
    await expect(page.getByText("Denial Review Workbench", { exact: true })).toBeVisible();
    for (const caseId of ["case-001", "case-002", "case-003"]) {
      await expect(page.getByRole("cell", { name: caseId, exact: true })).toBeVisible();
    }
    await expect(page.getByText("Case queue unavailable", { exact: true })).toHaveCount(0);
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await expect(page.getByRole("button", { name: "Run Review" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Explore sample", exact: true })).toHaveCount(1);
      await expect(page.getByText("Sample preview unavailable", { exact: true })).toHaveCount(2);
      const sampleResponse = page.waitForResponse((response) =>
        response.url() === `${backendOrigin}/demo-fallback/case-002` &&
        response.request().method() === "GET"
      );
      await page.getByRole("button", { name: "Explore sample", exact: true }).click();
      expect((await sampleResponse).status()).toBe(200);
      await expect(page.getByText("Synthetic example · Read-only · No live AI analysis", { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Case 002: Missing documentation (sample)", exact: true })).toBeFocused();
      await expect(page.getByText("3 synthetic documents · 2 missing items", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /Approve|Replay/ })).toHaveCount(0);
      await expect(page.getByRole("textbox")).toHaveCount(0);
      const citation = page.getByRole("button", { name: /Authorization denied due to insufficient supporting documentation/ });
      await citation.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("region", { name: "Denial Letter", exact: true })).toBeFocused();
      await expect(page.locator("#doc-denial-letter mark")).toHaveText("Authorization denied due to insufficient supporting documentation.");
      await expect(page.getByRole("status").filter({ hasText: "Quote located in sample source text" })).toBeVisible();
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", viewport.width);
      await page.screenshot({ path: testInfo.outputPath(`sample-${viewport.width}.png`), fullPage: true });
      await page.getByRole("button", { name: "Back to case queue", exact: true }).click();
      await expect(page.getByRole("button", { name: "Explore sample", exact: true })).toBeFocused();
      await expect(page.getByRole("cell", { name: "case-002", exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", viewport.width);
    }
  } finally {
    await context.close();
    expect(violations, "Blocked browser requests violate the smoke policy").toEqual([]);
  }
});
