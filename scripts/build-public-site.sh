#!/bin/bash
# Build the static public preview from committed source.
#
# usage (from the repository root): scripts/build-public-site.sh <newOutDir> [expected.sha256]
#
# The source is one commit, exported with `git archive`, never the working tree: HEAD, or the
# commit named by DRW_COMMIT (a full 40-character id), which need not be checked out or merged.
# The working tree must be clean, and with DRW_COMMIT its frontend/package.json and
# frontend/bun.lock must equal the commit's, because frontend/node_modules comes from it.
# Two copies are built separately with the guarded build:public command and must be
# byte-identical. The site is dist/ plus the two static GET responses (see
# scripts/static_responses.py). With an expected list (`shasum -a 256` format, ./-relative
# paths) the site must equal it exactly, and only then is MANIFEST.txt marked release=yes.
# MANIFEST.txt binds the site to the commit, its tree and the exported subtrees.
#
# Nothing is installed, deployed or deleted, and no network is used. frontend/node_modules must
# already be installed from frontend/bun.lock; it is copied, not modified.
# Environment: DRW_PYTHON (default python3) must have requirements.txt installed. Bun and Node
# must be the pinned versions (EXPECT_BUN, EXPECT_NODE; the expected bytes depend on them).
set -uo pipefail
stop() { echo "STOP: $*"; exit 2; }
[ $# -ge 1 ] && [ $# -le 2 ] || stop "usage: scripts/build-public-site.sh <newOutDir> [expected.sha256]"
OUT="$1"; EXPECTED="${2:-}"; PY="${DRW_PYTHON:-python3}"
API_BASE="/"
EXPECT_BUN="${EXPECT_BUN:-1.3.8}"; EXPECT_NODE="${EXPECT_NODE:-v22.19.0}"
EXPORTED=(frontend data backend scripts)

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || stop "not inside a Git checkout"
[ "$(pwd -P)" = "$(cd "$ROOT" && pwd -P)" ] || stop "run from the repository root"
STATUS="$(git --no-optional-locks status --porcelain=v1 --untracked-files=normal)" || stop "cannot read the working tree status"
[ -z "$STATUS" ] || stop "the working tree is not clean; commit or set aside changes first"
REF="HEAD"
if [ -n "${DRW_COMMIT:-}" ]; then
  [[ "$DRW_COMMIT" =~ ^[0-9a-f]{40}$ ]] || stop "DRW_COMMIT must be a full 40-character commit id"
  REF="$DRW_COMMIT"
fi
COMMIT="$(git rev-parse --verify "$REF^{commit}")" || stop "cannot read commit $REF"
TREE="$(git rev-parse --verify "$COMMIT^{tree}")" || stop "cannot read the tree of $COMMIT"
SUBTREES=""
for p in "${EXPORTED[@]}"; do
  t="$(git rev-parse --verify "$COMMIT:$p")" || stop "$p is missing from $COMMIT"
  SUBTREES="$SUBTREES $p=$t"
done
for f in frontend/package.json frontend/bun.lock; do
  [ -f "$f" ] || stop "$f is missing from the working tree"
  cmp -s <(git show "$COMMIT:$f") "$f" || stop "$f in the working tree differs from $COMMIT (node_modules would not match)"
done
[ -d frontend/node_modules/vite ] || stop "frontend/node_modules is not installed (no install is performed here)"
ENVFILES="$(git ls-tree -r --name-only "$COMMIT" -- frontend)" || stop "cannot list $COMMIT:frontend"
! grep -qE '^frontend/\.env' <<<"$ENVFILES" || stop "an env file is tracked in frontend/ at $COMMIT"
PACKAGE="$(git show "$COMMIT:frontend/package.json")" || stop "cannot read frontend/package.json at $COMMIT"
grep -qF '"build:public": "tsc -b && bun check-public-build.ts"' <<<"$PACKAGE" || stop "build:public is not the reviewed command"
[ "$(bun --version)" = "$EXPECT_BUN" ] || stop "bun $(bun --version), expected $EXPECT_BUN"
[ "$(node --version)" = "$EXPECT_NODE" ] || stop "node $(node --version), expected $EXPECT_NODE"
"$PY" -I -c 'import sys; sys.exit(sys.version_info < (3, 11))' || stop "$PY is not Python 3.11 or newer"
[ ! -e "$OUT" ] || stop "$OUT already exists"
[ -z "$EXPECTED" ] || [ -f "$EXPECTED" ] || stop "expected list $EXPECTED not found"
mkdir -p "$OUT" || stop "cannot create $OUT"
OUT="$(cd "$OUT" && pwd -P)"
list() { ( cd "$1" && find . -type f | LC_ALL=C sort | tr '\n' '\0' | xargs -0 shasum -a 256 ); }

for n in 1 2; do
  B="$OUT/build-$n"
  mkdir "$B" || stop "cannot create build-$n"
  git archive --format=tar "$COMMIT" "${EXPORTED[@]}" | tar -xf - -C "$B" || stop "export $n failed"
  [ ! -e "$B/frontend/node_modules" ] || stop "the export of $COMMIT contains frontend/node_modules"
  # Each copy attempt gets a fresh destination, so a failed clone is never copied into. A partial
  # clone is left in place under its own name, not removed and not used.
  if cp -cR frontend/node_modules "$B/frontend/node_modules.clone" 2>/dev/null; then
    mv "$B/frontend/node_modules.clone" "$B/frontend/node_modules" || stop "dependency copy $n failed"
  else
    cp -R frontend/node_modules "$B/frontend/node_modules.copy" && mv "$B/frontend/node_modules.copy" "$B/frontend/node_modules" || stop "dependency copy $n failed"
  fi
  [ -d "$B/frontend/node_modules/vite" ] && [ ! -e "$B/frontend/node_modules/node_modules" ] || stop "dependency copy $n is not a plain copy"
  ( cd "$B/frontend" && env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production VITE_API_BASE="$API_BASE" bun run build:public ) >"$OUT/build-$n.log" 2>&1 || stop "build $n failed; see $OUT/build-$n.log"
  [ -f "$B/frontend/dist/index.html" ] || stop "build $n produced no index.html"
  mkdir "$OUT/site-$n" && cp -R "$B/frontend/dist/." "$OUT/site-$n/" || stop "cannot stage site $n"
  env -i PATH="$PATH" HOME="$HOME" "$PY" -I -B "$B/scripts/static_responses.py" "$B" "$OUT/site-$n" >"$OUT/static-$n.log" 2>&1 || stop "static responses $n failed; see $OUT/static-$n.log"
  list "$OUT/site-$n" >"$OUT/site-$n.sha256" || stop "cannot list site $n"
done
cmp -s "$OUT/site-1.sha256" "$OUT/site-2.sha256" || stop "two builds of the same commit differ; see site-1.sha256 and site-2.sha256"
MAPS="$(find "$OUT/site-1" -name '*.map')" || stop "cannot search site 1"
[ -z "$MAPS" ] || stop "output contains a source map file: $MAPS"
grep -rlE 'sourceMappingURL|127\.0\.0\.1' "$OUT/site-1" >/dev/null; rc=$?
[ "$rc" -eq 1 ] || stop "output references a source map or a loopback address, or could not be searched (grep exit $rc)"
# The bundle keeps the unused development default as one string literal; any other local address is refused.
LOCAL="$(cat "$OUT"/site-1/assets/*.js "$OUT/site-1/index.html" | { grep -o 'localhost[^"]*' || true; } | LC_ALL=C sort | uniq -c | tr -s ' ' | sed 's/^ //')" || stop "cannot search for local addresses"
[ -z "$LOCAL" ] || [ "$LOCAL" = "1 localhost:8000" ] || stop "unexpected local address in output: $LOCAL"
grep -rlF 'https://workbench.yuanliu.dev' "$OUT/site-1/assets" >/dev/null; rc=$?
[ "$rc" -eq 1 ] || stop "output references the former public API origin, or could not be searched (grep exit $rc)"
if [ -n "$EXPECTED" ]; then
  cmp -s <(LC_ALL=C sort -k2 "$EXPECTED") <(LC_ALL=C sort -k2 "$OUT/site-1.sha256") || { diff <(LC_ALL=C sort -k2 "$EXPECTED") <(LC_ALL=C sort -k2 "$OUT/site-1.sha256"); stop "site differs from the expected list"; }
  EXPECTED_SHA="$(shasum -a 256 <"$EXPECTED" | cut -d' ' -f1)" || stop "cannot hash the expected list"
fi
LOCK_SHA="$(git show "$COMMIT:frontend/bun.lock" | shasum -a 256 | cut -d' ' -f1)" || stop "cannot hash frontend/bun.lock at $COMMIT"
REQ_SHA="$(git show "$COMMIT:requirements.txt" | shasum -a 256 | cut -d' ' -f1)" || stop "cannot hash requirements.txt at $COMMIT"
PY_VERSION="$("$PY" -I -c 'import platform; print(platform.python_version())')" || stop "cannot read the Python version"
DEPS=""
for p in vite rollup esbuild typescript react react-dom @vitejs/plugin-react; do
  v="$(sed -n 's/^ *"version": "\([^"]*\)".*$/\1/p' "frontend/node_modules/$p/package.json" | head -1)"
  [ -n "$v" ] || stop "cannot read the installed version of $p"
  DEPS+="dep $p=$v"$'\n'
done
{
  echo "public preview site"
  echo "commit=$COMMIT"
  echo "tree=$TREE"
  echo "exported_subtrees=${SUBTREES# }"
  echo "frontend_bun_lock_sha256=$LOCK_SHA"
  echo "requirements_sha256=$REQ_SHA"
  echo "bun=$(bun --version) node=$(node --version) python=$PY_VERSION (bun and node enforced)"
  printf '%s' "$DEPS"
  echo "environment=NODE_ENV=production VITE_API_BASE=$API_BASE (VITE_OPERATOR_UI absent)"
  if [ -n "$EXPECTED" ]; then echo "builds=2 identical=yes expected_list_sha256=$EXPECTED_SHA"; else echo "builds=2 identical=yes expected_list=none"; fi
  if [ -n "$EXPECTED" ]; then echo "release=yes"; else echo "release=no (no expected list)"; fi
  echo "local_address_literals=${LOCAL:-none}"
  echo "site:"; cat "$OUT/site-1.sha256"
} >"$OUT/MANIFEST.txt" || stop "cannot write MANIFEST.txt"
if [ -n "$EXPECTED" ]; then KIND="equal to the expected list; release build"; else KIND="no expected list; not a release build"; fi
echo "PASS: commit $COMMIT built twice, identical, $KIND; site $OUT/site-1; manifest $OUT/MANIFEST.txt"
