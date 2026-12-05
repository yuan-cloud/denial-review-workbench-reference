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
  let backendReads = 0;
  let browserRequests = 0;
  // Context routing covers every page; service workers are blocked in config.
  // This observes browser traffic only. Backend isolation and GET-only behavior
  // are separate requirements; the synthetic-data manifest must also stay fixed.
  await context.route("**/*", async (route) => {
    const request = route.request();
    browserRequests++;
    const allowedMethod = ["GET", "HEAD"].includes(request.method());
    const allowedOrigin = allowedOrigins.has(new URL(request.url()).origin);
    const url = new URL(request.url());
    const allowedBackend = url.origin !== backendOrigin || (
      request.method() === "GET" &&
      ["/cases", "/demo-fallback/case-002"].includes(url.pathname) &&
      url.search === ""
    );
    if (!allowedMethod || !allowedOrigin || !allowedBackend || url.pathname.toLowerCase().startsWith("/runs")) {
      violations.push(`${request.method()} ${request.url()}`);
      await route.abort("blockedbyclient");
      return;
    }
    if (url.origin === backendOrigin) backendReads++;
    await route.continue();
  });
  await context.routeWebSocket("**/*", (socket) => {
    violations.push(`WebSocket ${socket.url()}`);
    socket.close();
  });
  async function recordDocumentsHeader(caseId: string, width: number) {
    const bounds = await page.locator(".sample-documents-header").boundingBox();
    if (!bounds) throw new Error("Documents header has no layout box");
    console.log(`Documents header ${caseId} at ${width}px: ${bounds.width} x ${bounds.height} CSS px`);
  }
  async function quiet(action: () => Promise<void>) {
    const before = browserRequests;
    await action();
    expect(browserRequests, "Exercise interactions must add no browser traffic").toBe(before);
  }
  function luminance(rgb: readonly number[]) {
    const channels = rgb.map(value => {
      const s = value / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }
  type Locator = ReturnType<typeof page.locator>;
  async function contrast(target: Locator, surface: Locator, foreground: number[], background: number[], minimum = 4.5) {
    await expect(target).toBeVisible();
    await expect(target).toHaveCSS("filter", "none");
    await expect(surface).toHaveCSS("background-image", "none");
    await expect(target).toHaveCSS("color", "rgb(" + foreground.join(", ") + ")");
    await expect(surface).toHaveCSS("background-color", "rgb(" + background.join(", ") + ")");
    await expect(target).toHaveCSS("opacity", "1");
    // No opacity/filter layer may invalidate the measured opaque surface.
    const ancestors = target.locator("xpath=ancestor::*");
    for (let i = 0; i < await ancestors.count(); i++) {
      await expect(ancestors.nth(i)).toHaveCSS("opacity", "1");
      await expect(ancestors.nth(i)).toHaveCSS("filter", "none");
    }
    const a = luminance(foreground), b = luminance(background);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    console.log("Measured contrast", foreground, background, ratio);
    expect(ratio).toBeGreaterThanOrEqual(minimum);
  }
  async function noticeContrast() {
    const notice = page.getByText("Synthetic example · Read-only · No live AI analysis", { exact: true });
    await expect(notice).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(notice).toHaveCSS("background-image", "none");
    await contrast(notice, notice.locator(".."), [71, 84, 103], [238, 242, 246]);
  }
  async function targets() {
    const buttons = page.locator(".public-preview button");
    for (let i = 0; i < await buttons.count(); i++) {
      const box = await buttons.nth(i).boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    const skip = page.getByRole("link", { name: /^Skip to/ });
    await skip.focus();
    const box = await skip.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(skip).toHaveCSS("outline-style", "solid");
    await expect(skip).toHaveCSS("outline-width", "3px");
  }
  const challengeOracles = {
    "case-001": { source: "Authorization Request", quote: "Physician order dated 04/08/2026 attached.", answer: "Not established" },
    "case-002": { source: "Clinical Notes", quote: "Progress notes last updated 02/10/2026, outside 30-day window.", answer: "Contradicted" },
    "case-003": { source: "Denial Letter", quote: "Conflicting denial reasons require compliance review before appeal.", answer: "Supported" },
  } as const;
  async function challengeJourney(caseId: keyof typeof challengeOracles, width: number) {
    const oracle = challengeOracles[caseId];
    const trafficAtStart = browserRequests;
    await page.mouse.move(0, 0);
    const open = page.getByRole("button", { name: "Try evidence challenge", exact: true });
    const region = page.getByRole("region", { name: "Evidence challenge", exact: true });
    await quiet(async () => {
      await open.focus();
      await page.keyboard.press("Enter");
      await expect(region.getByRole("button", { name: "Supported", exact: true })).toBeEnabled();
    });
    await targets();
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Case sections" })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Review findings", exact: true })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Source documents", exact: true })).toHaveCount(1);
    await expect(page.locator(".sample-documents-header")).toHaveCSS("position", "static");
    await noticeContrast();
    const policyBadge = page.locator(".sample-documents-header").getByText("2 policy excerpts", { exact: true });
    await contrast(policyBadge, policyBadge, [71, 84, 103], [238, 242, 246]);
    const surface = page.locator(".evidence-challenge");
    await contrast(region.locator(".challenge-claim"), surface, [16, 24, 40], [255, 255, 255]);
    await expect(region.locator(".challenge-claim")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await contrast(region.locator("blockquote").first(), surface, [16, 24, 40], [255, 255, 255]);
    const evidence = page.locator(".sample-citation").first();
    await contrast(evidence, evidence, [16, 24, 40], [255, 255, 255]);
    await expect(evidence).toHaveCSS("font-size", "16px");
    await contrast(evidence.locator(".sample-source-label"), evidence, [16, 24, 40], [255, 255, 255]);
    await expect(evidence.locator(".sample-source-label")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const label = page.locator(".sample-evidence-label").first();
    const reviewSurface = page.locator("#sample-review").locator("../..");
    await contrast(label, reviewSurface, [16, 24, 40], [255, 255, 255]);
    await expect(label).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(label.locator("..")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(page.locator("#sample-review")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const feedback = region.locator(".challenge-feedback").first();
    for (const answer of ["Supported", "Contradicted", "Not established"]) {
      const choice = region.getByRole("button", { name: answer, exact: true });
      await quiet(async () => {
        await choice.focus();
        await page.keyboard.press("Enter");
        await expect(choice).toBeFocused();
        await expect(choice).toHaveAttribute("aria-pressed", "true");
        await expect(feedback).toHaveText(new RegExp((answer === oracle.answer ? "Correct." : "Reconsider.") + " " + oracle.answer));
      });
      await expect(feedback).toHaveAttribute("aria-live", "polite");
      await expect(choice).toHaveCSS("text-decoration-line", "underline");
      await expect(choice).toHaveCSS("outline-color", "rgb(23, 74, 148)");
      await expect(choice).toHaveCSS("outline-width", "3px");
      await expect(choice).toHaveCSS("border-color", "rgb(71, 84, 103)");
      await contrast(choice, choice, [16, 24, 40], [255, 255, 255]);
      // Focus and control boundaries are necessary non-text cues.
      expect((luminance([255, 255, 255]) + 0.05) / (luminance([23, 74, 148]) + 0.05)).toBeGreaterThanOrEqual(3);
      expect((luminance([255, 255, 255]) + 0.05) / (luminance([71, 84, 103]) + 0.05)).toBeGreaterThanOrEqual(3);
    }
    await contrast(feedback, surface, [16, 24, 40], [255, 255, 255]);
    await expect(feedback).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const sourceControl = region.getByRole("button", { name: "Inspect authentic source", exact: true });
    await quiet(async () => {
      await sourceControl.hover();
    await contrast(sourceControl, sourceControl, [16, 24, 40], [238, 242, 246]);
    await sourceControl.focus();
    await page.keyboard.down("Space");
    await expect(sourceControl).toHaveCSS("border-width", "3px");
    await page.keyboard.up("Space");
    await expect(page.getByRole("region", { name: oracle.source, exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Return to citation", exact: true }).focus();
    await page.keyboard.press("Enter");
      await page.mouse.move(0, 0);
    });
    if (caseId === "case-002") {
      const altered = page.getByRole("region", { name: "Altered quotation: ungraded" });
      for (const answer of ["Matches", "Does not match"]) {
        await quiet(async () => {
          await altered.getByRole("button", { name: answer, exact: true }).focus();
          await page.keyboard.press("Enter");
          await expect(altered.getByRole("status")).toContainText("Ungraded:");
          await expect(altered.getByRole("status")).not.toContainText(/Correct|Reconsider/);
        });
      }
    }
    await page.screenshot({ path: testInfo.outputPath("challenge-" + caseId + "-" + width + ".png"), fullPage: true });
    const origins = ["Inspect authentic source", ...(caseId === "case-002" ? ["Inspect original wording"] : [])];
    for (const label of origins) {
      const origin = region.getByRole("button", { name: label, exact: true });
      await quiet(async () => {
        await origin.focus();
        await expect(origin).toBeInViewport({ ratio: 1 });
        const before = await page.getByRole("heading", { level: 1 }).boundingBox();
        await page.keyboard.press("Enter");
        const source = page.getByRole("region", { name: oracle.source, exact: true });
        const mark = source.locator("mark");
        await expect(source).toBeFocused();
        await expect(mark).toHaveText(oracle.quote);
        // Assertions precede any action that could auto-scroll the target.
        await expect(mark).toBeInViewport({ ratio: 1 });
        await expect(source).toHaveCSS("outline-width", "3px");
        const atSource = await page.getByRole("heading", { level: 1 }).boundingBox();
        if (width === 390) expect(Math.abs((before?.y ?? 0) - (atSource?.y ?? 0))).toBeGreaterThan(0);
        console.log("Source travel", caseId, label, width, before?.y, atSource?.y);
        await contrast(mark, mark, [16, 24, 40], [254, 240, 138]);
        await expect(mark).toHaveCSS("border-bottom-width", "2px");
        if (caseId === "case-002" && label === "Inspect original wording") {
          const badge = source.getByText("Evidence focus", { exact: true });
          await contrast(badge, badge, [23, 92, 211], [234, 242, 255]);
          if (width === 390) {
            const row = badge.locator("..");
            const copy = source.getByRole("heading", { name: oracle.source, exact: true }).locator("..");
            await expect(badge).toHaveCSS("min-width", "min-content");
            await expect(badge).toHaveCSS("overflow-wrap", "normal");
            await expect(badge).toHaveCSS("word-break", "normal");
            await expect(badge).toBeInViewport({ ratio: 1 });
            const [cardBox, headerBox, copyBox, badgeBox] = await Promise.all([
              source.boundingBox(), row.boundingBox(), copy.boundingBox(), badge.boundingBox(),
            ]);
            if (!cardBox || !headerBox || !copyBox || !badgeBox) throw new Error("Missing source header geometry");
            expect(headerBox.x).toBeGreaterThanOrEqual(cardBox.x);
            expect(headerBox.x + headerBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
            expect(badgeBox.y).toBeGreaterThanOrEqual(copyBox.y + copyBox.height);
            expect(badgeBox.x).toBeGreaterThanOrEqual(headerBox.x);
            expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(headerBox.x + headerBox.width);
            // This label fits at its intrinsic width at 390px, below its 100% cap.
            expect(badgeBox.width).toBeLessThan(headerBox.width);
            await expect(page.locator("html")).toHaveJSProperty("scrollWidth", width);
          }
        }
        await page.keyboard.press("Tab");
        await expect(page.getByRole("button", { name: "Return to citation", exact: true })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(origin).toBeFocused();
        await expect(origin).toBeInViewport({ ratio: 1 });
        console.log("Return travel", caseId, label, await page.getByRole("heading", { level: 1 }).boundingBox());
      });
    }
    await quiet(async () => {
      await page.emulateMedia({ forcedColors: "active" });
      const choice = region.getByRole("button", { name: oracle.answer, exact: true });
      await choice.focus();
      await page.keyboard.press("Enter");
      await expect(choice).toHaveCSS("border-style", "double");
      await expect(choice).toHaveCSS("text-decoration-line", "underline");
      await expect(choice).toHaveCSS("outline-style", "solid");
      await expect(feedback).toContainText("Correct.");
      await sourceControl.focus();
      await page.keyboard.press("Enter");
      const source = page.getByRole("region", { name: oracle.source, exact: true });
      await expect(source).toBeFocused();
      await expect(source.locator("mark")).toBeInViewport({ ratio: 1 });
      await expect(source.locator("mark")).toHaveCSS("border-bottom-style", "solid");
      await expect(source).toContainText("Evidence focus");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(sourceControl).toBeFocused();
      await expect(sourceControl).toBeInViewport({ ratio: 1 });
      await page.emulateMedia({ forcedColors: "none" });
      await region.getByRole("button", { name: "Close challenge" }).click();
      await expect(open).toBeFocused();
      await expect(page.locator("mark")).toHaveCount(0);
      await open.click();
      await expect(region.getByRole("button", { name: "Supported", exact: true })).toBeEnabled();
      await expect(region.locator(".challenge-feedback").first()).toBeEmpty();
      await region.getByRole("button", { name: oracle.answer, exact: true }).click();
    });
    expect(browserRequests, "Whole challenge journey adds no traffic").toBe(trafficAtStart);
    await expect(page.locator("html")).toHaveJSProperty("scrollWidth", width);
  }
  async function reloadReset(caseId: keyof typeof challengeOracles) {
    const oracle = challengeOracles[caseId];
    const open = page.getByRole("button", { name: "Try evidence challenge", exact: true });
    const region = page.getByRole("region", { name: "Evidence challenge", exact: true });
    const choice = region.getByRole("button", { name: oracle.answer, exact: true });
    const authenticity = region.getByRole("button", { name: "Does not match", exact: true });
    const feedback = region.locator(".challenge-feedback");
    const source = page.getByRole("region", { name: oracle.source, exact: true });
    await expect(page).toHaveURL(frontendOrigin + "/#" + caseId);
    await expect(open).toHaveAttribute("aria-expanded", "false");
    await quiet(async () => {
      await open.click();
      await choice.click();
      if (caseId === "case-002") await authenticity.click();
      await region.getByRole("button", { name: "Inspect authentic source", exact: true }).click();
      await expect(open).toHaveAttribute("aria-expanded", "true");
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await expect(feedback.first()).toContainText(`Correct. ${oracle.answer}.`);
      if (caseId === "case-002") {
        await expect(authenticity).toHaveAttribute("aria-pressed", "true");
        await expect(feedback.nth(1)).toContainText("Ungraded: the authentic source says “outside”");
      }
      await expect(source).toBeFocused();
      await expect(source.locator("mark")).toHaveText(oracle.quote);
      await expect(source.locator("mark")).toBeInViewport({ ratio: 1 });
    });
    // Reload boots directly from the case fragment. Legitimate load traffic is separate.
    const savedSample = caseId === "case-002" ? page.waitForResponse(response =>
      response.url() === `${backendOrigin}/demo-fallback/case-002` && response.request().method() === "GET"
    ) : null;
    const readsBeforeReload = backendReads;
    const trafficBeforeReload = browserRequests;
    await page.reload();
    if (savedSample) expect((await savedSample).status()).toBe(200);
    await expect(page).toHaveURL(frontendOrigin + "/#" + caseId);
    await expect(open).toHaveAttribute("aria-expanded", "false");
    await expect(region).toHaveCount(0);
    await expect(page.locator("mark")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Return to citation", exact: true })).toHaveCount(0);
    expect(backendReads - readsBeforeReload).toBe(caseId === "case-002" ? 1 : 0);
    expect(browserRequests - trafficBeforeReload).toBeGreaterThan(0);
    console.log("Reload traffic", caseId, browserRequests - trafficBeforeReload, backendReads - readsBeforeReload);
    await quiet(async () => {
      await open.click();
      await expect(region.getByRole("button", { name: "Supported", exact: true })).toBeEnabled();
      const answers = ["Supported", "Contradicted", "Not established"];
      if (caseId === "case-002") answers.push("Matches", "Does not match");
      for (const name of answers) {
        await expect(region.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "false");
      }
      await expect(region.getByRole("button", { pressed: true })).toHaveCount(0);
      await expect(feedback).toHaveText(caseId === "case-002" ? ["", ""] : [""]);
      await expect(page.locator("mark")).toHaveCount(0);
      await choice.click();
    });
  }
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
    const viewports = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
    // Capture the loaded queue before either interaction pass moves focus or scrolls.
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      const entryRole = viewport.width < 761 ? "listitem" : "cell";
      await expect(page.getByRole(entryRole, { name: "case-003", exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveJSProperty("scrollTop", 0);
      await page.screenshot({ path: testInfo.outputPath(`queue-${viewport.width}.png`), fullPage: false });
    }
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expect(page.getByRole("button", { name: "Run Review" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Explore sample for case-/ })).toHaveCount(3);
      await expect(page.getByText("Sample preview unavailable", { exact: true })).toHaveCount(0);
      const skipLink = page.getByRole("link", { name: "Skip to case queue" });
      await skipLink.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#case-queue")).toBeFocused();
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", viewport.width);
      await targets();
      await noticeContrast();
      if (viewport.width === 1280) {
        const pending = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "case-001", exact: true }) })
          .getByText("Pending review", { exact: true });
        await contrast(pending, pending, [71, 84, 103], [238, 242, 246]);
      }
      for (const [caseId, outcome] of [
        ["case-001", "Payer authorization received"],
        ["case-003", "Escalated for compliance review"],
      ] as const) {
        if (viewport.width < 761) {
          await expect(page.getByRole("listitem", { name: caseId })).toBeVisible();
          await expect(page.getByRole("table")).toHaveCount(0);
        }
        const explore = page.getByRole("button", { name: `Explore sample for ${caseId}` });
        const readsAtQueue = backendReads;
        const bounds = await explore.boundingBox();
        expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(bounds?.width ?? 0).toBeGreaterThanOrEqual(44);
        await explore.focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(new RegExp(`#${caseId}$`));
        await expect(page.getByRole("heading", { name: outcome })).toBeVisible();
        await expect(page.getByRole("textbox")).toHaveCount(0);
        await expect(page.getByRole("button", { name: /approve|run review|replay/i })).toHaveCount(0);
        await expect(page.getByRole("region", { name: "Example next action" })).toHaveCount(0);
        if (caseId === "case-003") {
          const detail = page.getByText("No appeal draft was generated.", { exact: false });
          await expect(detail).toContainText("This sample’s policy requires compliance review before an appeal when denial reasons conflict.");
          await expect(detail).toContainText("The payer cites both medical necessity and incomplete documentation.");
          await expect(detail).toContainText("functional assessment is overdue");
          await expect(detail).toBeInViewport({ ratio: 1 });
          await page.screenshot({ path: testInfo.outputPath(`case-003-landing-${viewport.width}.png`), fullPage: false });
        }
        await recordDocumentsHeader(caseId, viewport.width);
        await page.screenshot({ path: testInfo.outputPath(`${caseId}-${viewport.width}.png`), fullPage: true });
        const sourceLink = page.getByRole("button", { name: /“/ }).first();
        await sourceLink.focus();
        await page.keyboard.press("Enter");
        await expect(page.locator("section:focus mark")).toBeVisible();
        await page.keyboard.press("Tab");
        await expect(page.getByRole("button", { name: "Return to citation" })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(sourceLink).toBeFocused();
        await expect(page.locator("html")).toHaveJSProperty("scrollWidth", viewport.width);
        expect(backendReads).toBe(readsAtQueue);
        await challengeJourney(caseId, viewport.width);
        await page.goBack();
        await expect(explore).toBeFocused();
        await page.goForward();
        await expect(page.getByRole("heading", { name: outcome })).toBeVisible();
        await expect(page.getByRole("button", { name: "Try evidence challenge" })).toHaveAttribute("aria-expanded", "false");
        await page.getByRole("button", { name: "Back to case queue" }).click();
        await expect(explore).toBeFocused();
        await explore.click();
        await reloadReset(caseId);
        await page.getByRole("button", { name: "Back to case queue" }).click();
        await expect(page.getByRole("button", { name: /^Explore sample for case-/ })).toHaveCount(3);
      }
      const sampleResponse = page.waitForResponse((response) =>
        response.url() === `${backendOrigin}/demo-fallback/case-002` &&
        response.request().method() === "GET"
      );
      await page.getByRole("button", { name: "Explore sample for case-002", exact: true }).click();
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
      await recordDocumentsHeader("case-002", viewport.width);
      await page.screenshot({ path: testInfo.outputPath(`sample-${viewport.width}.png`), fullPage: true });
      await challengeJourney("case-002", viewport.width);
      await page.getByRole("button", { name: "Back to case queue", exact: true }).click();
      await expect(page.getByRole("button", { name: "Explore sample for case-002", exact: true })).toBeFocused();
      const queueEntry = viewport.width < 761 ? "listitem" : "cell";
      await expect(page.getByRole(queueEntry, { name: "case-002", exact: true })).toBeVisible();
      await page.goForward();
      await expect(page.getByRole("button", { name: "Try evidence challenge" })).toHaveAttribute("aria-expanded", "false");
      await page.goBack();
      await expect(page.getByRole("button", { name: "Explore sample for case-002", exact: true })).toBeFocused();
      await page.getByRole("button", { name: "Explore sample for case-002", exact: true }).click();
      await reloadReset("case-002");
      await page.getByRole("button", { name: "Back to case queue", exact: true }).click();
      await expect(page.getByRole("button", { name: /^Explore sample for case-/ })).toHaveCount(3);
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", viewport.width);
    }
  } finally {
    await context.close();
    expect(violations, "Blocked browser requests violate the smoke policy").toEqual([]);
  }
});
