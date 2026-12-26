#!/usr/bin/env bash
# r2 只读复算核验脚本：绝不写入留档目录；全部临时输出写入 mktemp -d 并在退出时清理。
# 用法：
#   bash repro_r2.sh [留档根目录，默认 /home/ai/mcp_cache_sim_20261227]
# 可选环境变量：INPUT_DIR（默认 $ARCHIVE_ROOT/inputs）、REFERENCE_JSON（默认 $ARCHIVE_ROOT/r2/outputs/cache_sim_results.json）、EXPECTED_SHA。
set -euo pipefail

ARCHIVE_ROOT="${1:-/home/ai/mcp_cache_sim_20261227}"
INPUT_DIR="${INPUT_DIR:-$ARCHIVE_ROOT/inputs}"
REFERENCE_JSON="${REFERENCE_JSON:-$ARCHIVE_ROOT/r2/outputs/cache_sim_results.json}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ ! -f "$REFERENCE_JSON" ]; then
    echo "reference JSON not found: $REFERENCE_JSON" >&2
    exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cache_sim_r2_repro.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

python3 - "$INPUT_DIR" <<'PYEOF'
import hashlib, json, pathlib, sys
in_dir = pathlib.Path(sys.argv[1])
m = json.loads((in_dir / "input_manifest.json").read_text(encoding="utf-8"))
for name, meta in m["inputs"].items():
    h = hashlib.sha256((in_dir / name).read_bytes()).hexdigest()
    assert h == meta["sha256"], f"input sha mismatch: {name}"
print("input manifest sha256 verification: OK", len(m["inputs"]), "files (read-only)")
PYEOF

python3 "$SCRIPT_DIR/run_simulation.py" --input-dir "$INPUT_DIR" --out-dir "$TMP_DIR/out" > "$TMP_DIR/run.log"

python3 - "$TMP_DIR/out" "$REFERENCE_JSON" "${EXPECTED_SHA:-}" <<'PYEOF'
import hashlib, json, pathlib, sys
out_dir = pathlib.Path(sys.argv[1])
ref = pathlib.Path(sys.argv[2])
expected_env = sys.argv[3]
b = (out_dir / "cache_sim_results.json").read_bytes()
rb = ref.read_bytes()
assert b == rb, "r2 replay output differs byte-for-byte from reference JSON"
sha = hashlib.sha256(b).hexdigest()
if expected_env:
    assert sha == expected_env, (sha, expected_env)
det = json.loads((out_dir / "determinism_check.json").read_text(encoding="utf-8"))
assert det["two_fresh_subprocess_runs_byte_identical"] is True
assert det["final_output_sha256"] == sha
print("r2 repro byte-identical check: OK", sha, len(b), "bytes (reference untouched)")
PYEOF
