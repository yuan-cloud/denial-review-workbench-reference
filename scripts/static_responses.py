"""Write the two static GET responses that the public preview reads.

usage: python -I -B scripts/static_responses.py <sourceRoot> <siteDir>

  cases                    the backend's own GET /cases response body, produced in process
                           (no server, no lifespan, no network, no model call)
  demo-fallback/case-002   the bytes of data/cases/case-002/saved_demo_run.json

Both files must not exist yet. Nothing else is written.
"""
import shutil
import sys
from pathlib import Path

if len(sys.argv) != 3:
    raise SystemExit("usage: static_responses.py <sourceRoot> <siteDir>")
root, site = Path(sys.argv[1]).resolve(), Path(sys.argv[2])
sys.path.insert(0, str(root / "backend"))

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402

# Not entered as a context manager, so the application's lifespan does not run.
response = TestClient(app).get("/cases")
if response.status_code != 200 or response.headers.get("content-type") != "application/json":
    raise SystemExit("STOP: GET /cases returned %s %s" % (response.status_code, response.headers.get("content-type")))
with open(site / "cases", "xb") as handle:
    handle.write(response.content)
(site / "demo-fallback").mkdir()
target = site / "demo-fallback" / "case-002"
if target.exists():
    raise SystemExit("STOP: %s already exists" % target)
shutil.copyfile(root / "data" / "cases" / "case-002" / "saved_demo_run.json", target)
