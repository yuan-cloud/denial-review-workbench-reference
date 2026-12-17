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
  async function checkApprovalControls(caseId: string) {
    // Count every matching button, including citations. Only case 001 has a legitimate match.
    await expect(page.getByRole("button", { name: /approve|run review|replay/i })).toHaveCount(caseId === "case-001" ? 1 : 0);
    if (caseId === "case-001") {
      const payerCitation = page.getByRole("group", { name: "Source for the authorization status", exact: true })
        .getByRole("button", { name: "Payer authorization letter “Authorization approved.”", exact: true });
      await expect(payerCitation.and(page.locator(".sample-citation"))).toHaveCount(1);
    }
  }

  async function checkFindingLabel(caseId: string) {
    const label = page.getByText("Recorded finding", { exact: true });
    await expect(label).toHaveCount(caseId === "case-003" ? 1 : 0);
    if (caseId === "case-003") await expect(label).toBeVisible();
    await expect(page.getByText(/^(Recorded (conflicts?|findings)|Conflicts)$/i)).toHaveCount(0);
  }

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
    const buttons = page.locator(".public-preview button, .public-preview .challenge-choice");
    expect(await buttons.count(), "Target check has controls to measure").toBeGreaterThan(0);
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
  // One public type scale: every heading, action and evidence text uses its role's size.
  async function typeScale(width: number) {
    const scope = page.locator(".public-preview");
    await expect(page.locator("body")).toHaveCSS("margin", "0px");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(243, 245, 248)");
    await expect(scope.getByRole("heading", { level: 1 })).toHaveCSS("font-size", width < 640 ? "20px" : "24px");
    const sizes: [string, Locator, string, string][] = [
      ["h2", scope.locator("h2"), "18px", "700"],
      ["action", scope.locator("button:not(.sample-citation)"), "15px", "600"],
      ["citation", scope.locator(".sample-citation"), "16px", "400"],
      ["source text", scope.locator(".sample-source-text, .sample-policy-text, .sample-notice-quote"), "16px", "400"],
    ];
    for (const [role, group, size, weight] of sizes) {
      const count = await group.count();
      expect(count, "Type scale role is present: " + role).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        await expect(group.nth(i)).toHaveCSS("font-size", size);
        await expect(group.nth(i)).toHaveCSS("font-weight", weight);
      }
      console.log("Type scale", width, role, count, size, weight);
    }
    await expect(scope.locator("button[style], label[style], h1[style]")).toHaveCount(0);
  }
  // Sizes and offsets from the first item, so scrolling the page does not change the result.
  // An element's layout box, or a plain failure when it has none.
  async function layoutBox(target: Locator) {
    const bounds = await target.boundingBox();
    if (!bounds) throw new Error("Missing layout box");
    return bounds;
  }
  async function boxes(group: Locator) {
    const result = [];
    for (let i = 0; i < await group.count(); i++) result.push(await layoutBox(group.nth(i)));
    const first = result[0];
    if (!first) throw new Error("Missing layout box");
    return result.map(item => ({ x: item.x - first.x, y: item.y - first.y, width: item.width, height: item.height }));
  }
  // Queue cards name their pill: a visible "Path" label, then the path. Case 001 is pending, not approved.
  async function cardPaths() {
    const cards = page.getByRole("listitem");
    await expect(cards.locator(".sample-card-path")).toHaveCount(3);
    await expect(cards.locator(".sample-card-path .workbench-status-pill")).toHaveText(["Pending review", "Missing Docs", "Escalation"]);
    const placed = [];
    for (const card of await cards.all()) {
      const label = card.locator(".sample-card-path").getByText("Path", { exact: true });
      await expect(label).toBeVisible();
      const [cardBox, labelBox, pillBox] = [await layoutBox(card), await layoutBox(label), await layoutBox(card.locator(".workbench-status-pill"))];
      // The label sits directly before its pill, on the pill's line, and both stay inside the card.
      expect(labelBox.x + labelBox.width).toBeLessThanOrEqual(pillBox.x);
      expect(pillBox.x - (labelBox.x + labelBox.width)).toBeLessThanOrEqual(12);
      expect(Math.abs((labelBox.y + labelBox.height / 2) - (pillBox.y + pillBox.height / 2))).toBeLessThanOrEqual(4);
      expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
      placed.push([labelBox.x - cardBox.x, pillBox.y - cardBox.y]);
    }
    // A longer path name does not wrap the label onto another line in one card and not in the others.
    // Identifier digits differ in width by a pixel or two; a wrap moves the label by far more.
    for (const [x, y] of placed) {
      expect(Math.abs(x - placed[0][0])).toBeLessThanOrEqual(8);
      expect(y).toBe(placed[0][1]);
    }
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
    // The caller followed a findings citation, so one findings-owned highlight is on the page.
    const findingsQuote = await page.locator("mark").allTextContents();
    expect(findingsQuote).toHaveLength(1);
    await quiet(async () => {
      await expect(open).toHaveAttribute("aria-expanded", "false");
      await expect(open).not.toHaveAttribute("aria-controls");
      await open.focus();
      await page.keyboard.press("Enter");
      await expect(region.getByRole("radio", { name: "Supported", exact: true })).toBeEnabled();
      await expect(open).toHaveAttribute("aria-expanded", "true");
      await expect(open).toHaveAttribute("aria-controls", "evidence-challenge-panel");
      await expect(region).toHaveAttribute("id", "evidence-challenge-panel");
      await expect(page.locator("mark")).toHaveText(findingsQuote);
      // The same control closes the panel, keeps focus and leaves the findings highlight alone.
      await page.keyboard.press("Enter");
      await expect(region).toHaveCount(0);
      await expect(open).toBeFocused();
      await expect(open).toHaveAttribute("aria-expanded", "false");
      await expect(open).not.toHaveAttribute("aria-controls");
      await expect(page.locator("mark")).toHaveText(findingsQuote);
      await expect(page.getByRole("button", { name: "Return to citation", exact: true })).toHaveCount(1);
      await page.keyboard.press("Enter");
      await expect(region.getByRole("radio", { name: "Supported", exact: true })).toBeEnabled();
      await region.getByRole("button", { name: "Close challenge" }).click();
      await expect(open).toBeFocused();
      await expect(page.locator("mark")).toHaveText(findingsQuote);
      await open.click();
      await expect(region.getByRole("radio", { name: "Supported", exact: true })).toBeEnabled();
      await page.mouse.move(0, 0);
    });
    await targets();
    await typeScale(width);
    await expect(page.locator(".public-preview [aria-pressed]")).toHaveCount(0);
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
    const judgment = region.getByRole("group", { name: "Judge the claim", exact: true });
    const options = judgment.locator(".challenge-choice");
    await expect(judgment.getByRole("radio")).toHaveCount(3);
    // Every judgment is defined against the packet, beside the choices it explains.
    await expect(judgment).toHaveAccessibleDescription(/^Supported: the packet says so\.\s*Contradicted: the packet says otherwise\.\s*Not established: the packet does not say enough\.$/);
    const judgmentKey = judgment.locator(".challenge-key");
    await expect(judgmentKey).toBeVisible();
    expect((await layoutBox(judgmentKey)).y).toBeLessThan((await layoutBox(options.first())).y);
    const atRest = await boxes(options);
    console.log("Choice geometry", caseId, width, JSON.stringify(atRest));
    await quiet(async () => {
      // Pointer press and release select without moving any option.
      await options.nth(1).hover();
      await page.mouse.down();
      expect(await boxes(options)).toEqual(atRest);
      await page.mouse.up();
      await expect(judgment.getByRole("radio", { name: "Contradicted", exact: true })).toBeChecked();
      expect(await boxes(options)).toEqual(atRest);
      await page.mouse.move(0, 0);
      // Arrow keys move and select inside the group, as in any native radio group.
      await judgment.getByRole("radio", { name: "Contradicted", exact: true }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(judgment.getByRole("radio", { name: "Not established", exact: true })).toBeFocused();
      await expect(judgment.getByRole("radio", { name: "Not established", exact: true })).toBeChecked();
      await page.keyboard.press("ArrowLeft");
      await expect(judgment.getByRole("radio", { name: "Contradicted", exact: true })).toBeChecked();
      await expect(judgment.getByRole("radio", { checked: true })).toHaveCount(1);
    });
    for (const answer of ["Supported", "Contradicted", "Not established"]) {
      const choice = judgment.getByRole("radio", { name: answer, exact: true });
      const option = choice.locator("..");
      const matches = answer === oracle.answer;
      await quiet(async () => {
        await choice.focus();
        await page.keyboard.press("Space");
        await expect(choice).toBeFocused();
        await expect(choice).toBeChecked();
        await expect(judgment.getByRole("radio", { checked: true })).toHaveCount(1);
        await expect(feedback).toContainText(`Your answer: ${answer}. This ${matches ? "matches" : "differs from"} the recorded judgment.`);
      });
      await expect(feedback).toHaveAttribute("aria-live", "polite");
      await expect(feedback).toHaveAttribute("aria-atomic", "true");
      await expect(feedback).not.toContainText(/Correct\.|Reconsider\./);
      // Selection is shown by the native mark and an inner ring; the box does not change.
      expect(await boxes(options)).toEqual(atRest);
      await expect(option).toHaveCSS("box-shadow", "rgb(23, 74, 148) 0px 0px 0px 2px inset");
      await expect(option).toHaveCSS("font-weight", "400");
      await expect(option).toHaveCSS("outline-style", "solid");
      await expect(option).toHaveCSS("outline-color", "rgb(23, 74, 148)");
      await expect(option).toHaveCSS("outline-width", "3px");
      await expect(option).toHaveCSS("border-color", "rgb(71, 84, 103)");
      await expect(option).toHaveCSS("border-width", "1px");
      await contrast(option, option, [16, 24, 40], [255, 255, 255]);
      // Focus and control boundaries are necessary non-text cues.
      expect((luminance([255, 255, 255]) + 0.05) / (luminance([23, 74, 148]) + 0.05)).toBeGreaterThanOrEqual(3);
      expect((luminance([255, 255, 255]) + 0.05) / (luminance([71, 84, 103]) + 0.05)).toBeGreaterThanOrEqual(3);
      await quiet(async () => {
        if (matches) {
          await expect(region.getByRole("button", { name: /recorded judgment/ })).toHaveCount(0);
          await expect(feedback).toContainText("You can change your answer.");
          return;
        }
        // A differing answer does not give the recorded judgment away until it is asked for.
        await expect(feedback).not.toContainText(oracle.answer);
        const reveal = region.getByRole("button", { name: "Show recorded judgment", exact: true });
        await reveal.focus();
        await page.keyboard.press("Enter");
        await expect(region.getByRole("button", { name: "Hide recorded judgment", exact: true })).toBeFocused();
        await expect(feedback).toContainText(`Your answer: ${answer}. The recorded judgment is ${oracle.answer}.`);
        await expect(choice).toBeChecked();
        await page.keyboard.press("Enter");
        await expect(feedback).not.toContainText(oracle.answer);
      });
    }
    if (caseId === "case-001") {
      // The explanation quotes the payer letter; the same words are in the letter shown on this page.
      await judgment.getByRole("radio", { name: oracle.answer, exact: true }).check();
      const payerSentence = "All required documentation received and verified.";
      await expect(feedback).toContainText(`The payer authorization letter says “${payerSentence}”`);
      await expect(feedback).toContainText("Payer authorization and pending human workbench approval are separate.");
      await expect(page.getByRole("region", { name: "Payer authorization letter", exact: true })).toContainText(payerSentence);
    }
    if (caseId !== "case-001") {
      // The recorded judgment rests on what a record states; the explanation says where that stops.
      await judgment.getByRole("radio", { name: oracle.answer, exact: true }).check();
      await expect(feedback).toContainText(caseId === "case-002"
        ? "The packet gives no service date to count from, so the interval cannot be recomputed here."
        : "Whether the two stated reasons are logically incompatible is a separate question, and it is not judged here.");
      await expect(feedback).toContainText(caseId === "case-002"
        ? "The clinical notes state that their last update, 02/10/2026, is outside the 30-day window"
        : "The denial letter states that conflicting denial reasons require compliance review before appeal");
      await expect(page.getByRole("region", { name: oracle.source, exact: true })).toContainText(oracle.quote);
    }
    await contrast(feedback, surface, [16, 24, 40], [255, 255, 255]);
    await expect(feedback).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const sourceControl = region.getByRole("button", { name: "Inspect authentic source", exact: true });
    await quiet(async () => {
      await sourceControl.hover();
    await contrast(sourceControl, sourceControl, [16, 24, 40], [238, 242, 246]);
    await sourceControl.focus();
    const policyHeading = region.getByRole("heading", { name: "Sample policy", exact: true });
    const unpressed = [await sourceControl.boundingBox(), await policyHeading.boundingBox()];
    await page.keyboard.down("Space");
    await expect(sourceControl).toHaveCSS("border-width", "3px");
    expect([await sourceControl.boundingBox(), await policyHeading.boundingBox()]).toEqual(unpressed);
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
          await altered.getByRole("radio", { name: answer, exact: true }).focus();
          await page.keyboard.press("Space");
          await expect(altered.getByRole("radio", { name: answer, exact: true })).toBeChecked();
          await expect(altered.getByRole("radio", { checked: true })).toHaveCount(1);
          await expect(altered.getByRole("status")).toContainText(`You chose: ${answer}. Ungraded:`);
          await expect(altered.getByRole("status")).toContainText("No score is assigned.");
          await expect(altered.getByRole("status")).toContainText("A quotation that matches its source is faithful to the wording. That alone does not make the statement true.");
          await expect(altered.getByRole("status")).not.toContainText(/Correct|Reconsider|recorded judgment/);
          await expect(altered.getByRole("button", { name: /recorded judgment/ })).toHaveCount(0);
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
        await expect(source).toHaveCSS("outline-style", "solid");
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
      const choice = judgment.getByRole("radio", { name: oracle.answer, exact: true });
      const option = choice.locator("..");
      await choice.focus();
      await page.keyboard.press("Space");
      await expect(choice).toBeChecked();
      await expect(option).toHaveCSS("border-style", "double");
      await expect(option).toHaveCSS("border-width", "3px");
      await expect(option).toHaveCSS("outline-style", "solid");
      expect(await boxes(options)).toEqual(atRest);
      await expect(feedback).toContainText(`Your answer: ${oracle.answer}. This matches the recorded judgment.`);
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
      await expect(region.getByRole("radio", { name: "Supported", exact: true })).toBeEnabled();
      await expect(region.locator(".challenge-feedback").first()).toBeEmpty();
      await expect(region.getByRole("radio", { checked: true })).toHaveCount(0);
      await region.getByRole("radio", { name: oracle.answer, exact: true }).click();
    });
    expect(browserRequests, "Whole challenge journey adds no traffic").toBe(trafficAtStart);
    await expect(page.locator("html")).toHaveJSProperty("scrollWidth", width);
  }
  async function reloadReset(caseId: keyof typeof challengeOracles) {
    const oracle = challengeOracles[caseId];
    const open = page.getByRole("button", { name: "Try evidence challenge", exact: true });
    const region = page.getByRole("region", { name: "Evidence challenge", exact: true });
    const choice = region.getByRole("radio", { name: oracle.answer, exact: true });
    const authenticity = region.getByRole("radio", { name: "Does not match", exact: true });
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
      await expect(choice).toBeChecked();
      await expect(feedback.first()).toContainText(`Your answer: ${oracle.answer}. This matches the recorded judgment.`);
      if (caseId === "case-002") {
        await expect(authenticity).toBeChecked();
        await expect(feedback.nth(1)).toContainText("You chose: Does not match.");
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
      await expect(region.getByRole("radio", { name: "Supported", exact: true })).toBeEnabled();
      const answers = ["Supported", "Contradicted", "Not established"];
      if (caseId === "case-002") answers.push("Matches", "Does not match");
      for (const name of answers) {
        await expect(region.getByRole("radio", { name, exact: true })).not.toBeChecked();
      }
      await expect(region.getByRole("radio", { checked: true })).toHaveCount(0);
      await expect(region.getByRole("button", { name: /recorded judgment/ })).toHaveCount(0);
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
      const entryRole = viewport.width < 900 ? "listitem" : "cell";
      await expect(page.getByRole(entryRole, { name: "case-003", exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveJSProperty("scrollTop", 0);
      if (viewport.width < 900) await cardPaths();
      // Case 003 is described by what its letter says, in the table and in the cards.
      await expect(page.getByText("The denial letter gives two reasons and says conflicting reasons need compliance review. No appeal draft was generated.", { exact: true })).toBeVisible();
      await expect(page.getByText(/issues conflict/)).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`queue-${viewport.width}.png`), fullPage: false });
    }
    // Between phone and desktop the queue must neither scroll sideways nor split a word across lines:
    // cards up to 899px wide, the table from 900px. The widths run table, cards, cards, so every change
    // of layout is waited for by the visibility check that follows the resize. A layout that wrongly
    // stays as it was is still there when that check gives up, so a moved breakpoint stops the run at
    // that check and nowhere else.
    for (const [width, entryRole] of [[900, "cell"], [899, "listitem"], [768, "listitem"]] as const) {
      await page.setViewportSize({ width, height: 1024 });
      await expect(page.getByRole(entryRole, { name: "case-003", exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", width);
      const table = page.getByRole("table");
      if (entryRole === "cell") {
        // A column cannot narrow below its longest word, so a table that fits its frame splits none.
        await expect(table).toHaveCSS("overflow-wrap", "break-word");
        expect((await layoutBox(table)).width).toBeLessThanOrEqual((await layoutBox(table.locator(".."))).width + 0.5);
      } else {
        await expect(table).toHaveCount(0);
        const titles = page.getByRole("listitem").getByRole("heading", { level: 3 });
        await expect(titles).toHaveCount(3);
        for (const title of await titles.all()) {
          expect((await layoutBox(title)).height, "Card titles stay on one line at tablet widths").toBeLessThan(30);
        }
        await cardPaths();
      }
    }
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      // The queue has settled into the layout for this width before anything is measured.
      await expect(page.getByRole(viewport.width < 900 ? "listitem" : "cell", { name: "case-003", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Run Review" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Explore sample for case-/ })).toHaveCount(3);
      await expect(page.getByText("Sample preview unavailable", { exact: true })).toHaveCount(0);
      const skipLink = page.getByRole("link", { name: "Skip to case queue" });
      await skipLink.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#case-queue")).toBeFocused();
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", viewport.width);
      await expect(page.locator("body")).toHaveCSS("margin", "0px");
      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(243, 245, 248)");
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
        if (viewport.width < 900) {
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
        // Keyboard navigation shows where focus landed.
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("outline-style", "solid");
        await expect(page.locator("#sample-review")).toContainText("Not stated in these documents");
        await expect(page.locator(".public-preview")).not.toContainText("Example Health Plan");
        await expect(page.getByRole("textbox")).toHaveCount(0);
        await checkApprovalControls(caseId);
        await expect(page.getByRole("region", { name: "Example next action" })).toHaveCount(0);
        if (caseId === "case-003") {
          const detail = page.getByText("No appeal draft was generated.", { exact: false });
          await expect(detail).toContainText("The denial letter gives two reasons, medical necessity and incomplete documentation, and says conflicting reasons need compliance review before an appeal.");
          await expect(detail).toContainText("This sample’s policy has a matching rule.");
          await expect(detail).toContainText("The clinical notes say a functional assessment is overdue under criteria they attribute to the payer.");
          await expect(detail).toContainText("The packet does not show that the two reasons contradict each other.");
          await expect(page.locator(".preview-stage")).toContainText("Stage not established.");
          await expect(detail).toBeInViewport({ ratio: 1 });
          await page.screenshot({ path: testInfo.outputPath(`case-003-landing-${viewport.width}.png`), fullPage: false });
        }
        await recordDocumentsHeader(caseId, viewport.width);
        await page.screenshot({ path: testInfo.outputPath(`${caseId}-${viewport.width}.png`), fullPage: true });
        // What is recorded here is one list of references per step. None is shown as support for a single fact or row.
        const factsCitations = page.getByRole("group", { name: "Citation recorded for the extracted facts", exact: true });
        const gapCitations = page.getByRole("group", { name: caseId === "case-001" ? "Citation recorded for the gap analysis" : "Citations recorded for the gap analysis", exact: true });
        await expect(factsCitations).toContainText("Recorded for the facts as a group, not as support for each one.");
        await expect(gapCitations).toContainText("Recorded for the analysis as a group, not matched to a single requirement.");
        await expect(factsCitations.locator(".sample-citation")).toHaveCount(1);
        await expect(gapCitations.locator(".sample-citation")).toHaveCount(caseId === "case-001" ? 1 : 2);
        const gapStatus = page.getByRole("table");
        await expect(gapStatus.getByRole("button")).toHaveCount(0);
        await expect(gapStatus).toHaveAccessibleDescription(caseId === "case-001"
          ? "Timing not established means the document is recorded as present, but the packet gives no service date to check the window against."
          : "Missing means the clinical notes in this packet report the requirement as unmet: the document is absent, or it falls outside the required window. The denial letter does not say which requirements are unmet.");
        if (caseId === "case-001") await expect(gapStatus).toContainText("No citation recorded for this progress-notes requirement.");
        await checkFindingLabel(caseId);
        await expect(page.getByText(/^Evidence for /)).toHaveCount(0);
        // The facts lead to the documents without citing anything.
        await page.getByRole("button", { name: "Go to source documents", exact: true }).focus();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("region", { name: "Source documents", exact: true })).toBeFocused();
        await expect(page.locator("mark")).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Return to citation" })).toHaveCount(0);
        const sourceLink = page.getByRole("button", { name: /“/ }).first();
        // A citation is named for the document region it opens.
        const sourceName = (await sourceLink.locator(".sample-source-label").textContent()) ?? "";
        expect(sourceName).toMatch(/^[A-Z][A-Za-z ]+$/);
        await expect(sourceLink).toHaveAccessibleName(new RegExp("^" + sourceName + " “[^“”]+”$"));
        await sourceLink.focus();
        await page.keyboard.press("Enter");
        await expect(page.locator("section:focus mark")).toBeVisible();
        await expect(page.locator("section:focus")).toHaveAccessibleName(sourceName);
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
        // Pointer navigation still moves focus to the heading, without drawing a ring.
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("outline-style", "none");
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
      await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("outline-style", "none");
      await expect(page.getByRole("region", { name: "Authorization Request", exact: true })).toContainText("Payer: Example Health Plan.");
      await expect(page.locator("#sample-review")).toContainText("Example Health Plan");
      await expect(page.locator("#sample-review")).not.toContainText("Not stated in these documents");
      await expect(page.getByText("3 synthetic documents · 2 missing items", { exact: true })).toBeVisible();
      await checkApprovalControls("case-002");
      await checkFindingLabel("case-002");
      await expect(page.getByRole("textbox")).toHaveCount(0);
      // A gap citation has a full-width row of its own under its requirement, and stays inside its own cell.
      const gapTable = page.getByRole("table").filter({ hasText: "Requirement" });
      const gapTableBox = await layoutBox(gapTable);
      const gapCitation = gapTable.getByRole("button", { name: /No signed physician order on file/ });
      const gapCitationBox = await layoutBox(gapCitation);
      const gapCellBox = await layoutBox(gapCitation.locator("xpath=ancestor::td[1]"));
      expect(gapCitationBox.width).toBeGreaterThan(gapTableBox.width - 24);
      expect(gapCitationBox.x + gapCitationBox.width).toBeLessThanOrEqual(gapTableBox.x + gapTableBox.width);
      expect(gapCitationBox.x).toBeGreaterThanOrEqual(gapCellBox.x);
      expect(gapCitationBox.x + gapCitationBox.width).toBeLessThanOrEqual(gapCellBox.x + gapCellBox.width);
      expect(gapCitationBox.y + gapCitationBox.height).toBeLessThanOrEqual(gapCellBox.y + gapCellBox.height);
      // The requirement and its status are read first; the citation follows and names its requirement.
      const requirementBox = await layoutBox(gapTable.getByRole("row", { name: /^signed physician order within 30 days Missing$/i }));
      expect(gapCitationBox.y).toBeGreaterThanOrEqual(requirementBox.y + requirementBox.height - 0.5);
      await expect(gapCitation).toHaveAccessibleDescription("signed physician order within 30 days");
      await expect(gapTable.getByRole("button")).toHaveCount(2);
      await expect(gapTable).toHaveAccessibleDescription("Missing means the clinical notes in this packet report the requirement as unmet: the document is absent, or it falls outside the required window. The denial letter does not say which requirements are unmet.");
      await expect(page.getByRole("group", { name: /recorded for the gap analysis$/ })).toHaveCount(0);
      const citation = page.getByRole("button", { name: /Authorization denied due to insufficient supporting documentation/ });
      await citation.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("region", { name: "Denial Letter", exact: true })).toBeFocused();
      await expect(citation).toHaveAccessibleName("Denial Letter “Authorization denied due to insufficient supporting documentation.”");
      await expect(page.locator(".sample-notice-quote")).toHaveText("Evidence quote: “Authorization denied due to insufficient supporting documentation.”");
      await expect(page.locator("#doc-denial-letter mark")).toHaveText("Authorization denied due to insufficient supporting documentation.");
      await expect(page.getByRole("status").filter({ hasText: "Quote located in sample source text" })).toBeVisible();
      const focusTitle = page.getByText("Evidence focus: Denial Letter", { exact: true });
      await contrast(focusTitle, focusTitle.locator(".."), [71, 84, 103], [238, 242, 246]);
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", viewport.width);
      await recordDocumentsHeader("case-002", viewport.width);
      await page.screenshot({ path: testInfo.outputPath(`sample-${viewport.width}.png`), fullPage: true });
      await challengeJourney("case-002", viewport.width);
      await page.getByRole("button", { name: "Back to case queue", exact: true }).click();
      await expect(page.getByRole("button", { name: "Explore sample for case-002", exact: true })).toBeFocused();
      const queueEntry = viewport.width < 900 ? "listitem" : "cell";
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
