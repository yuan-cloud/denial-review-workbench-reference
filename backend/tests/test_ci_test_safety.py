"""Offline CI safety policy and in-memory attacks; never import the tested modules.

Run with Python and /bin/bash, or discover with backend pytest.
These checks do not prove runtime ownership, browser behavior, or data integrity.
Exact-text checks are a deliberate tripwire, and PINNED_SHA256 freezes the reviewed
bytes of all four files: any edit must update this policy in the same reviewed change.
The semantic checks are what keep the next pinned version safe, so keep them strict.
"""

import ast
from collections import Counter
import hashlib
from pathlib import Path
import re
import subprocess
import unittest


WORKFLOW = ".github/workflows/ci.yml"
INTEGRATION = "backend/tests/test_integration.py"
CONFIG = "playwright.config.ts"
HARNESS = "e2e/harness.spec.ts"
FILES = (WORKFLOW, INTEGRATION, CONFIG, HARNESS)
PAID_CLASSES = {
    "TestCase002LivePipeline": 7,
    "TestCase001LiveApproval": 6,
    "TestCase003LiveEscalation": 6,
}
SKIP = 'pytest.mark.skip(reason="Paid/mutating coverage disabled unconditionally")'
FLAG = 'os.environ.get("DRW_INTEGRATION_OWNED_BACKEND") != "1"'
RELOAD_ACTIONS = '''await open.click();
      await choice.click();
      if (caseId === "case-002") await authenticity.click();
      await region.getByRole("button", { name: "Inspect authentic source", exact: true }).click();'''
# SHA-256 of each file's text as read (newlines normalized to LF), which equals `sha256sum` of the checkout.
PINNED_SHA256 = {
    WORKFLOW: "c5aa64d2b8316eafcff690c1c3a5a834792261680764ef1410deaca85a57de97",
    INTEGRATION: "dd6311d99b1dbeea03297880d80869be63358292910f40899efbb17ee1e2ad58",
    CONFIG: "28a4fb6e1dbf3bfc55cfc24eab87adb789a5c0090b3076ac9cdd63c6a171cd4a",
    HARNESS: "5d7bf9b6f3433f8e3323ca4c636c8a32a97ab221b9380cadb0d658c76bbfd289",
}


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def tree(source):
    return ast.parse(source)


def same(node, source):
    expected = tree(source).body[0]
    if isinstance(expected, ast.Expr):
        expected = expected.value
    return ast.dump(node) == ast.dump(expected)


def contains(node, source):
    require(any(same(part, source) for part in ast.walk(node)), source)


def compact(source):
    # Only strip standalone comments; URL strings must remain intact.
    source = re.sub(r"^\s*//[^\n]*$", "", source, flags=re.MULTILINE)
    return re.sub(r"\s+", "", source)


def fragments(source, *expected):
    actual = compact(source)
    for fragment in expected:
        require(compact(fragment) in actual, "Missing policy text: " + fragment)


def check_workflow(source):
    prefix = (
        "name: CI\n\non:\n  push:\n    branches: [main]\n"
        "  pull_request:\n    branches: [main]\n\n"
        "permissions:\n  contents: read\n\njobs:\n"
    )
    require(source.startswith(prefix), "Only the reviewed automatic triggers are allowed")
    require(not re.search(r"secrets|ANTHROPIC|has_anthropic|pull_request_target|workflow_dispatch|\$\{\{", source, re.I),
            "Automatic CI must not reference provider credentials or key switches")
    jobs = re.findall(r"^  ([a-z][a-z-]+):$", source[len(prefix):], re.M)
    require(jobs == ["backend-unit", "frontend-unit", "integration", "playwright", "security-grep"],
            "Unexpected CI jobs")
    require(source.count("DRW_INTEGRATION_OWNED_BACKEND") == 1, "Ownership flag must occur once")
    integration = source.split("  integration:\n")[1].split("  playwright:\n")[0]
    require('    env:\n      DRW_INTEGRATION_OWNED_BACKEND: "1"\n' in integration,
            "Only the integration job authorizes its child")
    require(len(re.findall(r"^\s+env:", source, re.M)) == 1, "Unexpected CI environment injection")
    require(not re.search(r"\b(?:uvicorn|nohup|curl|wget)\b|bun run (?:dev|preview)", source),
            "CI must not own competing servers or probe ambient services")
    runs = re.findall(r"^      - run: (.+)$", source, re.M)
    require(Counter(runs) == Counter([
        "pip install -r ../requirements.txt", "pip install -r ../requirements.txt",
        "python -m pytest tests/ -v --ignore=tests/test_integration.py",
        "bun install", "bun install", "bun run test", "bun run typecheck", "bun run build",
        "python -m pytest tests/test_integration.py -v -ra",
        "pip install -r requirements.txt", "cd frontend && bun install",
        "bun x playwright install --with-deps chromium", "bun x playwright test --reporter=list",
    ]), "CI commands must retain the reviewed gates")
    require("19 paid/mutating tests skipped" in source and "no paid coverage" in source,
            "Job names must disclose omitted coverage")
    require("      - name: Check for " in source and 'exit 1' in source,
            "Security gate must remain present")
    require(source.count("permissions:") == 1, "Workflow permissions are set once, read-only")
    require(len(re.findall(r"^\s+(?:- )?run: .+$", source, re.M)) == 14, "Every step command must be reviewed")
    require(set(re.findall(r"uses: (\S+)", source)) <= {
        "actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd",
        "actions/setup-python@a309ff8b426b58ec0e2a45f0f869d46889d02405",
        "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6",
        "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02",
    }, "Only reviewed, SHA-pinned actions are allowed")


def check_integration(source):
    module = tree(source)
    imports = []
    assignments = []
    functions = {}
    classes = {}
    for node in module.body:
        if isinstance(node, ast.Import):
            require(all(alias.asname is None for alias in node.names), "Import aliases are not reviewed")
            imports.extend(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            require(node.module == "pathlib" and len(node.names) == 1
                    and node.names[0].name == "Path" and node.names[0].asname is None,
                    "Unexpected from-import")
        elif isinstance(node, ast.Assign):
            assignments.append(node)
        elif isinstance(node, ast.FunctionDef):
            require(node.name not in functions, "Duplicate function")
            functions[node.name] = node
        elif isinstance(node, ast.ClassDef):
            require(node.name not in classes, "Duplicate class")
            classes[node.name] = node
        else:
            require(isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
                    and isinstance(node.value.value, str), "Executable collection-time statement")
    require(imports == ["json", "os", "socket", "subprocess", "sys", "time", "httpx", "pytest"],
            "Unexpected integration import")
    expected_assignments = [
        'pytestmark = pytest.mark.skipif(' + FLAG + ', reason="Integration requires explicit ownership: DRW_INTEGRATION_OWNED_BACKEND=1")',
        "BASE = None", "TIMEOUT = 90.0",
    ]
    require(len(assignments) == len(expected_assignments), "Unexpected module assignment")
    for node, expected in zip(assignments, expected_assignments):
        require(same(node, expected), "Unsafe collection-time assignment")
    require(set(functions) == {"owned_backend", "_load_expected"}, "Unexpected integration helper")
    require(set(classes) == {"TestIntegrationHarness", *PAID_CLASSES}, "Unexpected integration class")
    for name, cls in classes.items():
        require(not cls.bases and not cls.keywords, "Executable class definition")
        if name in PAID_CLASSES:
            require(len(cls.decorator_list) == 1 and same(cls.decorator_list[0], SKIP),
                    "Paid classes must be skipped without a condition")
            require(sum(isinstance(n, ast.FunctionDef) and n.name.startswith("test_")
                        for n in cls.body) == PAID_CLASSES[name], "Preserve all 19 paid cases")
        else:
            require(not cls.decorator_list, "Unexpected harness decorator")
        for statement in cls.body:
            require(isinstance(statement, ast.FunctionDef) or
                    (isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Constant)
                     and isinstance(statement.value.value, str)), "Executable class body")
    for node in ast.walk(module):
        if isinstance(node, ast.FunctionDef):
            require(not node.args.defaults and not any(node.args.kw_defaults), "Executable default argument")
            # Annotations on every parameter kind are evaluated when the def runs (Python 3.13).
            parameters = [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs,
                          *(extra for extra in (node.args.vararg, node.args.kwarg) if extra)]
            annotations = [a.annotation for a in parameters if a.annotation] + ([node.returns] if node.returns else [])
            require(all(isinstance(a, ast.Name) and a.id in {"str", "dict"} for a in annotations),
                    "Executable annotation")
            for decorator in node.decorator_list:
                require(any(same(decorator, 'pytest.fixture(scope="' + scope + '")')
                            for scope in ("module", "class")), "Executable function decorator")
    owned = functions["owned_backend"]
    require(len(owned.decorator_list) == 1 and same(owned.decorator_list[0], 'pytest.fixture(scope="module")'),
            "Owned backend must be a lazy module fixture")
    require(same(owned.body[0], 'if ' + FLAG + ':\n    pytest.skip("Owned backend is disabled")'),
            "Ownership must be checked before any socket or child creation")
    for fragment in (
        'backend_dir = Path(__file__).resolve().parents[1]',
        'child_env = {"PATH": os.defpath, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONNOUSERSITE": "1", "ANTHROPIC_API_KEY": "", "FRONTEND_URL": "http://127.0.0.1"}',
        'listener.bind(("127.0.0.1", 0))', 'listener.listen(128)',
        'base_url = f"http://127.0.0.1:{listener.getsockname()[1]}"',
        'subprocess.Popen([sys.executable, "-B", "-m", "uvicorn", "app.main:app", "--fd", str(listener.fileno()), "--lifespan", "on", "--log-level", "warning"], cwd=backend_dir, env=child_env, pass_fds=(listener.fileno(),), stdin=subprocess.DEVNULL)',
        'httpx.Client(base_url=base_url, timeout=1.0, trust_env=False, follow_redirects=False)',
        'deadline = time.monotonic() + 15.0', 'process.terminate()',
        'process.wait(timeout=5.0)', 'process.kill()',
    ):
        contains(owned, fragment)
    allowed_calls = {
        "os.environ.get", "pytest.skip", "Path", "Path(__file__).resolve",
        "socket.socket", "listener.bind", "listener.listen", "listener.getsockname",
        "subprocess.Popen", "str", "listener.fileno", "httpx.Client", "time.monotonic",
        "process.poll", "pytest.fail", "client.get", "time.sleep",
        "process.terminate", "process.wait", "process.kill",
    }
    # Decorators are matched exactly above; only the fixture body is call-checked here.
    owned_calls = Counter(ast.unparse(n.func) for statement in owned.body
                          for n in ast.walk(statement) if isinstance(n, ast.Call))
    require(set(owned_calls) <= allowed_calls, "Unreviewed call in owned fixture")
    require(all(owned_calls[name] == 1 for name in ("socket.socket", "listener.bind", "subprocess.Popen", "httpx.Client")),
            "Exactly one owned socket, child and client")
    require(any(isinstance(n, ast.Try) and n.finalbody for n in ast.walk(owned)), "Cleanup must be unconditional")
    harness = classes["TestIntegrationHarness"]
    tests = [n for n in harness.body if isinstance(n, ast.FunctionDef)]
    require([n.name for n in tests] == ["test_health", "test_cases_list"], "Only two GET tests may run")
    require(all([a.arg for a in n.args.args] == ["self", "owned_backend"] for n in tests),
            "GET tests must request the owned fixture")
    requests = [n for scope in (owned, harness) for n in ast.walk(scope)
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                and isinstance(n.func.value, ast.Name) and n.func.value.id in {"client", "owned_backend"}]
    require([ast.unparse(n) for n in requests] == ["client.get('/health')", "owned_backend.get('/health')", "owned_backend.get('/cases')"],
            "Only the two local GET paths are permitted")
    require({ast.unparse(n.func) for n in ast.walk(harness) if isinstance(n, ast.Call)} <= {"owned_backend.get", "r.json"},
            "Running GET tests may only use the owned client")


def check_browser(config, harness):
    fragments(config,
        'testDir: "./e2e",', 'testMatch: ["**/e2e/harness.spec.ts"],',
        'serviceWorkers: "block",', 'metadata: { backendOrigin },', 'baseURL: frontendOrigin,',
        'const frontendOrigin = `http://127.0.0.1:${frontendPort}`;',
        'const backendOrigin = `http://127.0.0.1:${backendPort}`;',
        'const serverEnv = { VITE_PORT: String(frontendPort), VITE_API_BASE: backendOrigin, FRONTEND_URL: frontendOrigin, ANTHROPIC_API_KEY: "", };',
        '''const cleanEnv = 'env -i PATH="$PATH" VITE_PORT="$VITE_PORT" VITE_API_BASE="$VITE_API_BASE" FRONTEND_URL="$FRONTEND_URL" ANTHROPIC_API_KEY="" PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1';''',
        'command: `cd backend && ${cleanEnv} python3 -B -m uvicorn app.main:app --host 127.0.0.1 --port ${backendPort}`,',
        'command: `cd frontend && ${cleanEnv} bun run build && ${cleanEnv} bun run preview --host 127.0.0.1 --port ${frontendPort} --strictPort`,',
        'url: `${backendOrigin}/health`,', 'url: frontendOrigin,',
    )
    for key, count in (("testMatch", 1), ("serviceWorkers", 1), ("webServer", 1), ("command", 2), ("url", 2)):
        require(len(re.findall(r"\b" + key + r"\s*:", config)) == count, "Duplicate/missing config property: " + key)
    require(re.findall(r"reuseExistingServer\s*:\s*(\w+)", config) == ["false", "false"], "Servers must be exclusively owned")
    require(not re.search(r"\bport\s*:|\.\.\.process\.env", config), "No deprecated readiness or ambient environment copy")
    require(compact(config).count("env:serverEnv,") == 2, "Both children need the same environment")
    fragments(harness,
        'const allowedOrigins = new Set([frontendOrigin, backendOrigin]);',
        'expect(url.protocol).toBe("http:");', 'expect(url.hostname).toBe("127.0.0.1");',
        '''await context.route("**/*", async (route) => {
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
        });''',
        'await context.routeWebSocket("**/*", (socket) => { violations.push(`WebSocket ${socket.url()}`); socket.close(); });',
        'response.url() === `${backendOrigin}/cases` && response.request().method() === "GET"',
        'expect(response.status()).toBe(200);',
        'for (const caseId of ["case-001", "case-002", "case-003"]) { await expect(page.getByRole("cell", { name: caseId, exact: true })).toBeVisible(); }',
        'await expect(page.getByText("Case queue unavailable", { exact: true })).toHaveCount(0);',
        'await expect(page.getByRole("button", { name: "Run Review" })).toHaveCount(0);',
        '''const sampleResponse = page.waitForResponse((response) =>
          response.url() === `${backendOrigin}/demo-fallback/case-002` &&
          response.request().method() === "GET"
        );''',
        'expect((await sampleResponse).status()).toBe(200);',
        'const readsAtQueue = backendReads;', 'expect(backendReads).toBe(readsAtQueue);',
        'await expect(page.getByRole("button", { name: /^Explore sample for case-/ })).toHaveCount(3);',
        'await expect(page.getByRole("button", { name: "Return to citation" })).toBeFocused();',
        'finally { await context.close(); expect(violations, "Blocked browser requests violate the smoke policy").toEqual([]); }',
    )
    fragments(harness,
        'let browserRequests = 0;',
        'expect(browserRequests, "Exercise interactions must add no browser traffic").toBe(before);',
        'expect(browserRequests, "Whole challenge journey adds no traffic").toBe(trafficAtStart);',
        'await expect(mark).toHaveText(oracle.quote);',
        'await expect(mark).toBeInViewport({ ratio: 1 });',
        'await expect(origin).toBeFocused(); await expect(origin).toBeInViewport({ ratio: 1 });',
        'await expect(choice).toBeChecked();',
        'await page.emulateMedia({ forcedColors: "active" });',
        'await expect(option).toHaveCSS("border-style", "double");',
        'await expect(page.locator(".public-preview [aria-pressed]")).toHaveCount(0);',
        'await expect(feedback).not.toContainText(oracle.answer); const reveal =',
        'await expect(page.locator("mark")).toHaveText(findingsQuote); await expect(page.getByRole("button", { name: "Return to citation", exact: true })).toHaveCount(1);',
        'expect(await boxes(options)).toEqual(atRest); await expect(option).toHaveCSS("box-shadow",',
        'await expect(region.locator(".challenge-feedback").first()).toBeEmpty();',
        'await page.reload();',
        'expect(backendReads - readsBeforeReload).toBe(caseId === "case-002" ? 1 : 0);',
        'expect(browserRequests - trafficBeforeReload).toBeGreaterThan(0);',
        'await challengeJourney(caseId, viewport.width);',
        'await challengeJourney("case-002", viewport.width);',
    )
    fragments(harness,
        'await contrast(notice, notice.locator(".."), [71, 84, 103], [238, 242, 246]);',
        'await noticeContrast(); const policyBadge =',
        'await targets(); await noticeContrast(); if (viewport.width === 1280)',
        'await contrast(policyBadge, policyBadge, [71, 84, 103], [238, 242, 246]);',
        'background: number[], minimum = 4.5) {',
        'expect(ratio).toBeGreaterThanOrEqual(minimum);',
        'await contrast(pending, pending, [71, 84, 103], [238, 242, 246]);',
        'expect(badgeBox.y).toBeGreaterThanOrEqual(copyBox.y + copyBox.height);',
        'expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(headerBox.x + headerBox.width);',
        'await reloadReset(caseId);', 'await reloadReset("case-002");',
        'expect(gapCitationBox.width).toBeGreaterThan(gapTableBox.width - 24);',
        'await expect(table).toHaveCSS("overflow-wrap", "break-word"); expect((await layoutBox(table)).width).toBeLessThanOrEqual((await layoutBox(table.locator(".."))).width + 0.5);',
    )
    # Layout, readability and attribution witnesses: each is a decisive assertion, not a count of lines.
    fragments(harness,
        'const titles = page.getByRole("listitem").getByRole("heading", { level: 3 }); await expect(titles).toHaveCount(3);',
        'expect((await layoutBox(title)).height, "Card titles stay on one line at tablet widths").toBeLessThan(30); } await cardPaths();',
        'if (viewport.width < 900) await cardPaths();',
        'await expect(cards.locator(".sample-card-path")).toHaveCount(3);',
        'await expect(cards.locator(".sample-card-path .workbench-status-pill")).toHaveText(["Pending review", "Missing Docs", "Escalation"]);',
        'expect(Math.abs(x - placed[0][0])).toBeLessThanOrEqual(8);',
        'expect(y).toBe(placed[0][1]);',
        # Table, cards, cards: each change of layout is waited for, so a moved breakpoint stops at one check.
        'for (const [width, entryRole] of [[900, "cell"], [899, "listitem"], [768, "listitem"]] as const) { await page.setViewportSize({ width, height: 1024 }); await expect(page.getByRole(entryRole, { name: "case-003", exact: true })).toBeVisible();',
        # A missing layout box is a stated failure, never a silent skip.
        'async function layoutBox(target: Locator) { const bounds = await target.boundingBox(); if (!bounds) throw new Error("Missing layout box"); return bounds; }',
        'expect(await buttons.count(), "Target check has controls to measure").toBeGreaterThan(0);',
        'expect(box?.width ?? 0).toBeGreaterThanOrEqual(44); expect(box?.height ?? 0).toBeGreaterThanOrEqual(44); } const skip =',
        # The page background is measured twice: on every case page (type scale) and on the queue.
        'const scope = page.locator(".public-preview"); await expect(page.locator("body")).toHaveCSS("margin", "0px"); await expect(page.locator("body")).toHaveCSS("background-color", "rgb(243, 245, 248)");',
        'await expect(page.locator("body")).toHaveCSS("background-color", "rgb(243, 245, 248)"); await targets(); await noticeContrast(); if (viewport.width === 1280)',
        '["citation", scope.locator(".sample-citation"), "16px", "400"],',
        '["source text", scope.locator(".sample-source-text, .sample-policy-text, .sample-notice-quote"), "16px", "400"],',
        'expect(count, "Type scale role is present: " + role).toBeGreaterThan(0);',
        'expect(gapCitationBox.x + gapCitationBox.width).toBeLessThanOrEqual(gapCellBox.x + gapCellBox.width);',
        'expect(gapCitationBox.y).toBeGreaterThanOrEqual(requirementBox.y + requirementBox.height - 0.5);',
        'await expect(gapCitation).toHaveAccessibleDescription("signed physician order within 30 days");',
        'await expect(factsCitations).toContainText("Recorded for the facts as a group, not as support for each one.");',
        'await expect(gapCitations).toContainText("Recorded for the analysis as a group, not matched to a single requirement.");',
        'await expect(gapStatus.getByRole("button")).toHaveCount(0);',
        'if (caseId === "case-001") await expect(gapStatus).toContainText("No citation recorded for this progress-notes requirement.");',
        'await expect(page.getByRole("region", { name: "Source documents", exact: true })).toBeFocused(); await expect(page.locator("mark")).toHaveCount(0);',
        'await expect(judgment).toHaveAccessibleDescription(/^Supported: the packet says so',
        '"The packet gives no service date to count from, so the interval cannot be recomputed here."',
        '"Whether the two stated reasons are logically incompatible is a separate question, and it is not judged here."',
        'await expect(detail).toContainText("This sample’s policy has a matching rule.");',
        'await expect(page.getByText(/issues conflict/)).toHaveCount(0);',
        'await contrast(focusTitle, focusTitle.locator(".."), [71, 84, 103], [238, 242, 246]);',
    )
    reload_body = harness.partition("async function reloadReset(")[2].partition("\n  }\n")[0]
    reload_body = compact(reload_body)
    require(reload_body.count("awaitpage.reload();") == 1, "Expected one reloadReset navigation")
    setup, reset = reload_body.split("awaitpage.reload();")
    fragments(setup, RELOAD_ACTIONS,
        'await expect(open).toHaveAttribute("aria-expanded", "true");',
        'await expect(choice).toBeChecked();',
        'await expect(feedback.first()).toContainText(`Your answer: ${oracle.answer}. This matches the recorded judgment.`);',
        'await expect(authenticity).toBeChecked();',
        'await expect(feedback.nth(1)).toContainText("Ungraded: the authentic source says “outside”");',
        'await expect(source).toBeFocused(); await expect(source.locator("mark")).toHaveText(oracle.quote);',
    )
    require(setup.endswith(compact('''await expect(source.locator("mark")).toBeInViewport({ ratio: 1 });
      });
      const savedSample = caseId === "case-002" ? page.waitForResponse(response =>
        response.url() === `${backendOrigin}/demo-fallback/case-002` && response.request().method() === "GET"
      ) : null;
      const readsBeforeReload = backendReads;
      const trafficBeforeReload = browserRequests;''')), "Reload must immediately follow the observed source and read accounting")
    fragments(reset,
        'if (savedSample) expect((await savedSample).status()).toBe(200);',
        'await expect(region).toHaveCount(0);',
        'await expect(open).toHaveAttribute("aria-expanded", "false");',
        'await expect(page.locator("mark")).toHaveCount(0);',
        'if (caseId === "case-002") answers.push("Matches", "Does not match");',
        'await expect(region.getByRole("radio", { name, exact: true })).not.toBeChecked();',
        'await expect(region.getByRole("radio", { checked: true })).toHaveCount(0);',
        'await expect(feedback).toHaveText(caseId === "case-002" ? ["", ""] : [""]);',
    )
    require(harness.index("await context.route(") < harness.index("await page.goto("), "Guard must precede navigation")
    require(not re.search(r"page\.route\(|\.evaluate\(|connectToServer\(|\$\$?eval\(|evaluateHandle\(|addInitScript\(|exposeFunction\(|exposeBinding\(", harness), "Unreviewed browser action")
    require(re.findall(r"^import .*$", harness, re.M) == ['import { test, expect } from "@playwright/test";']
            and len(re.findall(r"^test\(", harness, re.M)) == 1, "One reviewed browser test only")
    fragments(harness, "async ({ page, context }, testInfo) => {")
    require(not re.search(r"\bfetch\s*\(|\.request\s*\.|\brequest\.(?:get|head|post|put|patch|delete|fetch)\s*\(|"
                          r"\btest\.(?:beforeAll|beforeEach|afterAll|afterEach|describe|extend|use)\b|\brequire\s*\(|\bimport\s*\(",
                          harness), "Requests outside the guarded browser context are not allowed")
    require(not re.search(r"\bglobal(?:Setup|Teardown)\b", config), "No unreviewed global setup")
    # The only "/*" allowed in the spec is inside its two "**/*" route globs.
    require("/*" not in config and harness.count("/*") == harness.count('"**/*"'), "Block comments are not allowed")
    # Fragment checks ignore layout, so also require each critical line to exist as live code.
    for text, live_code_pattern in (
        (config, r'^\s*testMatch: \["\*\*/e2e/harness\.spec\.ts"\],$'),
        (config, r'^\s*serviceWorkers: "block",$'),
        (harness, r'^\s*await context\.route\("\*\*/\*", async \(route\) => \{$'),
        (harness, r'^\s*await route\.abort\("blockedbyclient"\);$'),
        (harness, r'^\s*await page\.goto\("/"\);$'),
    ):
        require(len(re.findall(live_code_pattern, text, re.M)) == 1, "Policy line must be live code: " + live_code_pattern)
    for token in ("context.route(", "route.abort(", "route.continue(", "page.goto(", "context.routeWebSocket("):
        require(harness.count(token) == 1, "Browser guard token must occur once: " + token)
    # Remove the guard's own reviewed uses; any other request or fetch reference bypasses context.route.
    unguarded_text = harness
    for reviewed_use in ("const request = route.request();", "response.request()", "request.method()", "request.url()"):
        unguarded_text = unguarded_text.replace(reviewed_use, "")
    require(not re.search(r"\brequest\b|\bfetch\b|APIRequest|\bnew\s+WebSocket\b", unguarded_text),
            "Requests outside the guarded browser context are not allowed")
    require(not re.search(r"\b(?:test|testInfo)\s*\.\s*(?:skip|fixme|fail|slow|only)\b", harness),
            "The browser smoke must not be skipped or weakened")


def validate(sources):
    require(set(sources) == set(FILES), "Validate the four named production test/config sources only")
    check_workflow(sources[WORKFLOW])
    check_integration(sources[INTEGRATION])
    check_browser(sources[CONFIG], sources[HARNESS])
    for relative in FILES:
        digest = hashlib.sha256(sources[relative].encode("utf-8")).hexdigest()
        require(digest == PINNED_SHA256[relative],
                relative + " changed (sha256 " + digest + "); review it, then update PINNED_SHA256 in the same change")


class TestCITestSafety(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[2]
        cls.sources = {}
        for relative in FILES:
            path = root / relative
            current = path
            while current != root:
                require(not current.is_symlink(), "Source symlink: " + relative)
                current = current.parent
            require(path.is_file(), "Source must be a regular file: " + relative)
            cls.sources[relative] = path.read_text(encoding="utf-8")

    def test_checked_in_policy(self):
        validate(self.sources)

    def test_security_grep_exit_statuses(self):
        validate(self.sources)
        # Assemble the match label so this scanned test source does not trigger the grep.
        label = "P" + "HI"
        marker = f"      - name: Check for {label} patterns\n        run: |\n"
        workflow = self.sources[WORKFLOW]
        self.assertEqual(workflow.count(marker), 1)
        lines = workflow.split(marker, 1)[1].splitlines()
        self.assertTrue(lines and all(line.startswith("          ") for line in lines))
        script = "\n".join(line[10:] for line in lines) + "\n"
        # Exercise the actual workflow shell body without scanning files or loading shell profiles.
        cases = (
            (0, 1, f"::error::{label} patterns detected in source files\n"),
            (1, 0, "No configured sensitive-term matches reported.\n"),
            (2, 1, "::error::Sensitive-term grep failed (exit 2); scan incomplete.\n"),
            (127, 1, "::error::Sensitive-term grep failed (exit 127); scan incomplete.\n"),
        )
        for grep_exit, expected_exit, expected_stdout in cases:
            with self.subTest(grep_exit=grep_exit):
                result = subprocess.run(
                    ["/bin/bash", "--noprofile", "--norc", "-e", "-o", "pipefail", "-c",
                     f"grep() {{ return {grep_exit}; }}\n" + script],
                    cwd=Path(__file__).resolve().parents[2],
                    env={"PATH": "/usr/bin:/bin"}, stdin=subprocess.DEVNULL,
                    capture_output=True, text=True, timeout=5,
                )
                self.assertEqual(result.returncode, expected_exit)
                self.assertEqual(result.stdout, expected_stdout)
                self.assertEqual(result.stderr, "")

    def test_browser_semantic_positive(self):
        # Layout changes still satisfy semantic guards; byte pins remain separate.
        harness = self.sources[HARNESS].replace("const before = browserRequests;", "const before  =  browserRequests;")
        check_browser(self.sources[CONFIG], harness)

    def test_adversarial_mutations(self):
        attacks = [
            ("automatic secret injection", WORKFLOW, "    needs: [backend-unit]", "    needs: [backend-unit]\n    key: ${{ secrets.ANTHROPIC_API_KEY }}"),
            ("unprotected trigger", WORKFLOW, "  pull_request:", "  pull_request_target:"),
            ("duplicate server ownership", WORKFLOW, "      - run: bun install", "      - run: uvicorn app.main:app --port 8000\n      - run: bun install"),
            ("collection-time network", INTEGRATION, "BASE = None", 'BASE = httpx.get("http://127.0.0.1:8000/health")'),
            ("arbitrary target fallback", INTEGRATION, 'base_url = f"http://127.0.0.1:{listener.getsockname()[1]}"', 'base_url = os.environ.get("BACKEND_URL", "http://localhost:8000")'),
            ("key-activated paid tests", INTEGRATION, "@" + SKIP, '@pytest.mark.skipif(not os.environ.get("ANTHROPIC_API_KEY"), reason="key required")'),
            ("missing unconditional skip", INTEGRATION, "@" + SKIP + "\n", ""),
            ("fixed integration port", INTEGRATION, 'listener.bind(("127.0.0.1", 0))', 'listener.bind(("127.0.0.1", 8000))'),
            ("inherited provider key", INTEGRATION, '"ANTHROPIC_API_KEY": ""', '"ANTHROPIC_API_KEY": os.environ.get("ANTHROPIC_API_KEY")'),
            ("redirect to foreign target", INTEGRATION, "follow_redirects=False", "follow_redirects=True"),
            ("mutating browser selection", CONFIG, '["**/e2e/harness.spec.ts"]', '["**/e2e/*.spec.ts"]'),
            ("server reuse", CONFIG, "reuseExistingServer: false", "reuseExistingServer: true"),
            ("missing service worker block", CONFIG, '    serviceWorkers: "block",\n', ""),
            ("unsanitized child", CONFIG, "env -i PATH=", "env PATH="),
            ("post-transmission assertions only", HARNESS, 'await context.route("**/*", async (route) => {', 'context.on("request", async (route) => {'),
            ("page-only interception", HARNESS, "await context.route(", "await page.route("),
            ("transmit forbidden request", HARNESS, 'await route.abort("blockedbyclient");', "await route.continue();"),
            ("allow mutating method", HARNESS, '["GET", "HEAD"]', '["GET", "HEAD", "POST"]'),
        ]
        attacks += [
            ("ambient POST from a running test", INTEGRATION, '        r = owned_backend.get("/cases")\n',
             '        r = owned_backend.get("/cases")\n        httpx.post("http://127.0.0.1:8000/runs", json={})\n'),
            ("second child inherits environment", INTEGRATION, "            stdin=subprocess.DEVNULL,\n        )\n",
             "            stdin=subprocess.DEVNULL,\n        )\n        shadow = subprocess.Popen([sys.executable], env=os.environ)\n"),
            ("API request bypasses browser guard", HARNESS, "  } finally {", "    await context.request.post(`${backendOrigin}/runs`);\n  } finally {"),
            ("Node fetch bypasses browser guard", HARNESS, "  } finally {", '    await fetch(`${backendOrigin}/runs`, { method: "POST" });\n  } finally {'),
            ("policy text hidden in block comment", CONFIG, '    serviceWorkers: "block",', '    /* serviceWorkers: "block", */'),
            ("unreviewed named step", WORKFLOW, "      - run: python -m pytest tests/test_integration.py -v -ra",
             "      - name: Extra\n        run: python -m http.server 8000 &\n      - run: python -m pytest tests/test_integration.py -v -ra"),
            ("job-level write permissions", WORKFLOW, "    needs: [backend-unit, frontend-unit]", "    needs: [backend-unit, frontend-unit]\n    permissions: write-all"),
            ("unpinned third-party action", WORKFLOW, "      - run: bun x playwright test --reporter=list",
             "      - uses: example/action@v1\n      - run: bun x playwright test --reporter=list"),
            ("aliased API request client", HARNESS, "  } finally {",
             "    const api = context.request;\n    await api.post(`${backendOrigin}/runs`);\n  } finally {"),
            ("skipped browser smoke", HARNESS, "async ({ page, context }, testInfo) => {",
             'async ({ page, context }, testInfo) => {\n  test.skip(true, "disable smoke");'),
            ("keyword-only annotation network", INTEGRATION, "    def test_confidence_high(self, run_result):",
             '    def test_confidence_high(self, run_result, *, trap: httpx.get("http://127.0.0.1:8000/health")):'),
            ("early return in browser smoke", HARNESS, "  try {\n", "  try {\n    return;\n"),
            ("early return in GET test", INTEGRATION, '        r = owned_backend.get("/health")\n',
             '        return\n        r = owned_backend.get("/health")\n'),
            ("CI gate allowed to fail", WORKFLOW, "    name: Backend pytest (unit + routes)\n",
             "    name: Backend pytest (unit + routes)\n    continue-on-error: true\n"),
            ("no-op shell for a gate", WORKFLOW, "      - run: python -m pytest tests/test_integration.py -v -ra\n",
             '      - run: python -m pytest tests/test_integration.py -v -ra\n        shell: "true {0}"\n'),
        ]
        attacks += [
            ("browser $eval", HARNESS, "  } finally {", '    await page.$eval("body", () => 0);\n  } finally {'),
            ("browser $$eval", HARNESS, "  } finally {", '    await page.$$eval("body", () => 0);\n  } finally {'),
            ("browser evaluateHandle", HARNESS, "  } finally {", '    await page.evaluateHandle(() => 0);\n  } finally {'),
            ("browser addInitScript", HARNESS, "  } finally {", '    await page.addInitScript(() => 0);\n  } finally {'),
            ("browser exposeFunction", HARNESS, "  } finally {", '    await page.exposeFunction("extra", () => 0);\n  } finally {'),
            ("browser exposeBinding", HARNESS, "  } finally {", '    await page.exposeBinding("extra", () => 0);\n  } finally {'),
            ("unguarded frontend runs path", HARNESS, ' || url.pathname.toLowerCase().startsWith("/runs")', ""),
            ("unchecked static preview traffic", HARNESS, "expect(backendReads).toBe(readsAtQueue);", ""),
            ("missing backend allowlist", HARNESS, " || !allowedBackend", ""),
            ("runs path in backend allowlist", HARNESS,
             '["/cases", "/demo-fallback/case-002"]', '["/cases", "/demo-fallback/case-002", "/runs"]'),
            ("missing Run Review prohibition", HARNESS,
             '      await expect(page.getByRole("button", { name: "Run Review" })).toHaveCount(0);\n', ""),
            ("missing sample response waiter", HARNESS,
             '''      const sampleResponse = page.waitForResponse((response) =>
        response.url() === `${backendOrigin}/demo-fallback/case-002` &&
        response.request().method() === "GET"
      );''', ""),
            ("changed sample GET predicate", HARNESS,
             'response.url() === `${backendOrigin}/demo-fallback/case-002` &&\n        response.request().method() === "GET"',
             'response.url() === `${backendOrigin}/demo-fallback/case-002` &&\n        response.request().method() === "HEAD"'),
            ("weakened sample success assertion", HARNESS,
             'expect((await sampleResponse).status()).toBe(200);',
             'expect((await sampleResponse).status()).toBeLessThan(500);'),
        ]
        attacks += [
            ("missing total traffic counter", HARNESS, "    browserRequests++;\n", ""),
            ("unchecked challenge traffic", HARNESS,
             'expect(browserRequests, "Exercise interactions must add no browser traffic").toBe(before);', ""),
            ("unchecked whole journey", HARNESS,
             'expect(browserRequests, "Whole challenge journey adds no traffic").toBe(trafficAtStart);', ""),
            ("unchecked authentic quote", HARNESS, 'await expect(mark).toHaveText(oracle.quote);', ""),
            ("unchecked source viewport", HARNESS, 'await expect(mark).toBeInViewport({ ratio: 1 });', ""),
            ("unchecked return viewport", HARNESS, 'await expect(origin).toBeFocused();\n        await expect(origin).toBeInViewport({ ratio: 1 });', 'await expect(origin).toBeFocused();'),
            ("missing forced colors", HARNESS, 'await page.emulateMedia({ forcedColors: "active" });', ""),
            ("missing reload accounting", HARNESS,
             'expect(backendReads - readsBeforeReload).toBe(caseId === "case-002" ? 1 : 0);', ""),
            ("missing case002 challenge", HARNESS, 'await challengeJourney("case-002", viewport.width);', ""),
        ]
        attacks += [
            ("old neutral foreground", HARNESS, 'notice.locator(".."), [71, 84, 103]', 'notice.locator(".."), [102, 112, 133]'),
            ("unmeasured case notices", HARNESS, "    await noticeContrast();\n    const policyBadge =", "    const policyBadge ="),
            ("closed unanswered reload", HARNESS, RELOAD_ACTIONS, ""),
            ("close after reload preconditions", HARNESS, "    await page.reload();",
             '    await region.getByRole("button", { name: "Close challenge" }).click();\n    await page.reload();'),
        ]
        attacks += [
            ("recorded judgment given away", HARNESS,
             "        await expect(feedback).not.toContainText(oracle.answer);\n        const reveal =", "        const reveal ="),
            ("challenge clears a findings highlight", HARNESS,
             '      await expect(page.locator("mark")).toHaveText(findingsQuote);\n      await expect(page.getByRole("button", { name: "Return to citation", exact: true })).toHaveCount(1);',
             '      await expect(page.getByRole("button", { name: "Return to citation", exact: true })).toHaveCount(1);'),
            ("selection may resize options", HARNESS,
             '      expect(await boxes(options)).toEqual(atRest);\n      await expect(option).toHaveCSS("box-shadow",',
             '      await expect(option).toHaveCSS("box-shadow",'),
            ("pressed-state buttons return", HARNESS,
             '    await expect(page.locator(".public-preview [aria-pressed]")).toHaveCount(0);\n', ""),
            ("queue table may outgrow its frame", HARNESS,
             '        expect((await layoutBox(table)).width).toBeLessThanOrEqual((await layoutBox(table.locator(".."))).width + 0.5);\n', ""),
            ("gap citations may be squeezed", HARNESS,
             '      expect(gapCitationBox.width).toBeGreaterThan(gapTableBox.width - 24);\n', ""),
            ("answers survive reload", HARNESS,
             '      await expect(region.getByRole("radio", { checked: true })).toHaveCount(0);\n      await expect(region.getByRole("button", { name: /recorded judgment/ })).toHaveCount(0);',
             '      await expect(region.getByRole("button", { name: /recorded judgment/ })).toHaveCount(0);'),
        ]
        attacks += [
            ("card titles checked vacuously", HARNESS, "        await expect(titles).toHaveCount(3);\n", ""),
            ("tablet cards lose their path check", HARNESS, "        await cardPaths();\n      }", "      }"),
            ("phone cards lose their path check", HARNESS, "      if (viewport.width < 900) await cardPaths();\n", ""),
            ("card paths may be unlabelled or wrong", HARNESS,
             '    await expect(cards.locator(".sample-card-path .workbench-status-pill")).toHaveText(["Pending review", "Missing Docs", "Escalation"]);\n', ""),
            ("card path may wrap in one card only", HARNESS, "      expect(y).toBe(placed[0][1]);\n", ""),
            ("card path may sit differently in one card", HARNESS, "      expect(Math.abs(x - placed[0][0])).toBeLessThanOrEqual(8);\n", ""),
            ("tablet widths visited in an order that races the layout", HARNESS,
             '[[900, "cell"], [899, "listitem"], [768, "listitem"]]', '[[768, "listitem"], [899, "listitem"], [900, "cell"]]'),
            ("target check may be vacuous", HARNESS,
             '    expect(await buttons.count(), "Target check has controls to measure").toBeGreaterThan(0);\n', ""),
            ("touch targets unmeasured", HARNESS,
             "      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);\n    }\n    const skip =", "    }\n    const skip ="),
            ("case page background unchecked", HARNESS,
             '    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(243, 245, 248)");\n    await expect(scope.getByRole("heading", { level: 1 }))',
             '    await expect(scope.getByRole("heading", { level: 1 }))'),
            ("queue background unchecked", HARNESS,
             '      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(243, 245, 248)");\n      await targets();', "      await targets();"),
            ("evidence text may shrink", HARNESS,
             '["citation", scope.locator(".sample-citation"), "16px", "400"]', '["citation", scope.locator(".sample-citation"), "13px", "400"]'),
            ("gap citation may leave its cell", HARNESS,
             "      expect(gapCitationBox.x + gapCitationBox.width).toBeLessThanOrEqual(gapCellBox.x + gapCellBox.width);\n", ""),
            ("gap citation may precede its requirement", HARNESS,
             "      expect(gapCitationBox.y).toBeGreaterThanOrEqual(requirementBox.y + requirementBox.height - 0.5);\n", ""),
            ("gap citation loses its requirement", HARNESS,
             '      await expect(gapCitation).toHaveAccessibleDescription("signed physician order within 30 days");\n', ""),
            ("group reference shown as support for each fact", HARNESS,
             '        await expect(factsCitations).toContainText("Recorded for the facts as a group, not as support for each one.");\n', ""),
            ("unassigned reference placed in a requirement row", HARNESS,
             '        await expect(gapStatus.getByRole("button")).toHaveCount(0);\n', ""),
            ("absent citation no longer stated", HARNESS,
             '        if (caseId === "case-001") await expect(gapStatus).toContainText("No citation recorded for this progress-notes requirement.");\n', ""),
            ("answers survive closing", HARNESS,
             '      await expect(region.locator(".challenge-feedback").first()).toBeEmpty();\n', ""),
            ("judgments left undefined", HARNESS, "    await expect(judgment).toHaveAccessibleDescription(", "    await expect(judgment).not.toHaveAccessibleDescription("),
            ("limit of the recorded judgment dropped", HARNESS,
             '"Whether the two stated reasons are logically incompatible is a separate question, and it is not judged here."',
             '"The two stated reasons are logically incompatible."'),
            ("recorded summary restated as the page's finding", HARNESS,
             "      await expect(page.getByText(/issues conflict/)).toHaveCount(0);\n", ""),
        ]
        expected_reasons = {
            "card titles checked vacuously": "Missing policy text: const titles =",
            "tablet cards lose their path check": "Missing policy text: expect((await layoutBox(title)).height",
            "phone cards lose their path check": "Missing policy text: if (viewport.width < 900) await cardPaths();",
            "card paths may be unlabelled or wrong": 'Missing policy text: await expect(cards.locator(".sample-card-path .workbench-status-pill"))',
            "card path may wrap in one card only": "Missing policy text: expect(y).toBe(placed[0][1]);",
            "card path may sit differently in one card": "Missing policy text: expect(Math.abs(x - placed[0][0]))",
            "tablet widths visited in an order that races the layout": "Missing policy text: for (const [width, entryRole] of [[900,",
            "target check may be vacuous": "Missing policy text: expect(await buttons.count()",
            "touch targets unmeasured": "Missing policy text: expect(box?.width ?? 0)",
            "case page background unchecked": 'Missing policy text: const scope = page.locator(".public-preview");',
            "queue background unchecked": 'Missing policy text: await expect(page.locator("body")).toHaveCSS("background-color", "rgb(243, 245, 248)"); await targets();',
            "evidence text may shrink": 'Missing policy text: ["citation", scope.locator(".sample-citation"), "16px", "400"],',
            "gap citation may leave its cell": "Missing policy text: expect(gapCitationBox.x + gapCitationBox.width).toBeLessThanOrEqual(gapCellBox.x",
            "gap citation may precede its requirement": "Missing policy text: expect(gapCitationBox.y).toBeGreaterThanOrEqual(requirementBox.y",
            "gap citation loses its requirement": "Missing policy text: await expect(gapCitation).toHaveAccessibleDescription",
            "group reference shown as support for each fact": "Missing policy text: await expect(factsCitations).toContainText",
            "unassigned reference placed in a requirement row": 'Missing policy text: await expect(gapStatus.getByRole("button")).toHaveCount(0);',
            "absent citation no longer stated": 'Missing policy text: if (caseId === "case-001") await expect(gapStatus)',
            "answers survive closing": 'Missing policy text: await expect(region.locator(".challenge-feedback").first()).toBeEmpty();',
            "judgments left undefined": "Missing policy text: await expect(judgment).toHaveAccessibleDescription",
            "limit of the recorded judgment dropped": 'Missing policy text: "Whether the two stated reasons',
            "recorded summary restated as the page's finding": "Missing policy text: await expect(page.getByText(/issues conflict/))",
            "recorded judgment given away": "Missing policy text: await expect(feedback).not.toContainText(oracle.answer); const reveal =",
            "challenge clears a findings highlight": 'Missing policy text: await expect(page.locator("mark")).toHaveText(findingsQuote);',
            "selection may resize options": "Missing policy text: expect(await boxes(options)).toEqual(atRest);",
            "pressed-state buttons return": 'Missing policy text: await expect(page.locator(".public-preview [aria-pressed]"))',
            "answers survive reload": 'Missing policy text: await expect(region.getByRole("radio", { checked: true })).toHaveCount(0);',
            "gap citations may be squeezed": "Missing policy text: expect(gapCitationBox.width)",
            "queue table may outgrow its frame": 'Missing policy text: await expect(table).toHaveCSS("overflow-wrap", "break-word");',
            "old neutral foreground": "Missing policy text: await contrast(notice,",
            "unmeasured case notices": "Missing policy text: await noticeContrast(); const policyBadge =",
            "closed unanswered reload": "Missing policy text: await open.click();",
            "close after reload preconditions": "Reload must immediately follow the observed source and read accounting",
            "missing total traffic counter": 'Missing policy text: await context.route("**/*"',
            "unchecked challenge traffic": 'Missing policy text: expect(browserRequests, "Exercise interactions',
            "unchecked whole journey": 'Missing policy text: expect(browserRequests, "Whole challenge',
            "unchecked authentic quote": "Missing policy text: await expect(mark).toHaveText(oracle.quote);",
            "unchecked source viewport": "Missing policy text: await expect(mark).toBeInViewport",
            "unchecked return viewport": "Missing policy text: await expect(origin).toBeFocused();",
            "missing forced colors": "Missing policy text: await page.emulateMedia",
            "missing reload accounting": "Missing policy text: expect(backendReads - readsBeforeReload)",
            "missing case002 challenge": 'Missing policy text: await challengeJourney("case-002"',
            "automatic secret injection": "Automatic CI must not reference provider credentials",
            "unprotected trigger": "Only the reviewed automatic triggers are allowed",
            "duplicate server ownership": "CI must not own competing servers",
            "collection-time network": "Unsafe collection-time assignment",
            "arbitrary target fallback": "listener.getsockname()[1]",
            "key-activated paid tests": "Paid classes must be skipped without a condition",
            "missing unconditional skip": "Paid classes must be skipped without a condition",
            "fixed integration port": 'listener.bind(("127.0.0.1", 0))',
            "inherited provider key": '"ANTHROPIC_API_KEY": ""',
            "redirect to foreign target": "follow_redirects=False",
            "mutating browser selection": 'testMatch: ["**/e2e/harness.spec.ts"]',
            "server reuse": "Servers must be exclusively owned",
            "missing service worker block": 'serviceWorkers: "block"',
            "unsanitized child": "const cleanEnv",
            "post-transmission assertions only": 'await context.route("**/*"',
            "page-only interception": 'await context.route("**/*"',
            "transmit forbidden request": 'await context.route("**/*"',
            "allow mutating method": 'await context.route("**/*"',
            "ambient POST from a running test": "Running GET tests may only use the owned client",
            "second child inherits environment": "Exactly one owned socket, child and client",
            "API request bypasses browser guard": "Requests outside the guarded browser context",
            "Node fetch bypasses browser guard": "Requests outside the guarded browser context",
            "policy text hidden in block comment": "Block comments are not allowed",
            "unreviewed named step": "Every step command must be reviewed",
            "job-level write permissions": "Workflow permissions are set once",
            "unpinned third-party action": "Only reviewed, SHA-pinned actions are allowed",
            "aliased API request client": "Requests outside the guarded browser context",
            "skipped browser smoke": "The browser smoke must not be skipped or weakened",
            "keyword-only annotation network": "Executable annotation",
            "early return in browser smoke": "e2e/harness.spec.ts changed",
            "early return in GET test": "backend/tests/test_integration.py changed",
            "CI gate allowed to fail": ".github/workflows/ci.yml changed",
            "no-op shell for a gate": ".github/workflows/ci.yml changed",
            "browser $eval": "Unreviewed browser action",
            "browser $$eval": "Unreviewed browser action",
            "browser evaluateHandle": "Unreviewed browser action",
            "browser addInitScript": "Unreviewed browser action",
            "browser exposeFunction": "Unreviewed browser action",
            "browser exposeBinding": "Unreviewed browser action",
            "unguarded frontend runs path": 'Missing policy text: await context.route("**/*"',
            "unchecked static preview traffic": "Missing policy text: expect(backendReads).toBe(readsAtQueue);",
            "missing backend allowlist": 'Missing policy text: await context.route("**/*"',
            "runs path in backend allowlist": 'Missing policy text: await context.route("**/*"',
            "missing Run Review prohibition": 'Missing policy text: await expect(page.getByRole("button", { name: "Run Review" }))',
            "missing sample response waiter": "Missing policy text: const sampleResponse = page.waitForResponse",
            "changed sample GET predicate": "Missing policy text: const sampleResponse = page.waitForResponse",
            "weakened sample success assertion": "Missing policy text: expect((await sampleResponse).status()).toBe(200);",
        }
        validate(self.sources)  # A broken baseline fails here instead of making every attack pass.
        for name, relative, old, new in attacks:
            with self.subTest(attack=name):
                require(old in self.sources[relative], "Stale mutation fixture: " + name)
                mutated = dict(self.sources)
                mutated[relative] = mutated[relative].replace(old, new, 1)
                with self.assertRaises(AssertionError, msg=name) as rejection:
                    validate(mutated)
                self.assertIn(expected_reasons[name], str(rejection.exception), "Rejected for an unintended reason: " + name)
                print("POLICY_MUTATION=PASS " + name)


if __name__ == "__main__":
    unittest.main(verbosity=2)
