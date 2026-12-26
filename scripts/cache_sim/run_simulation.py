#!/usr/bin/env python3
"""一键确定性复跑入口：独立子进程跑两遍 replay.py，逐字节比对后落盘最终结果与校验记录。

用法：
    python3 scripts/cache_sim/run_simulation.py --input-dir inputs --out-dir outputs

说明：
- 不访问网络、不访问数据库，只读取 --input-dir 内由 input_manifest.json 固定 sha256 的输入文件；
- 两遍均在全新 Python 解释器子进程中运行，排除进程内缓存或状态残留；
- cache_sim_results.json 内不含运行时间戳，跨机器相同输入+相同脚本必得相同字节。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPLAY = HERE / "replay.py"


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="CACHE08 deterministic double-run wrapper")
    ap.add_argument("--input-dir", required=True)
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args(argv)

    in_dir = Path(args.input_dir).resolve()
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="cache_sim_det_") as tmp:
        tdir = Path(tmp)
        run_paths = []
        for idx in (1, 2):
            p = tdir / f"run{idx}.json"
            proc = subprocess.run(
                [sys.executable, str(REPLAY), "--input-dir", str(in_dir), "--out", str(p)],
                capture_output=True, text=True, check=False,
            )
            if proc.returncode != 0:
                sys.stderr.write(proc.stdout + "\n" + proc.stderr)
                return proc.returncode or 1
            run_paths.append(p)
        b1, b2 = run_paths[0].read_bytes(), run_paths[1].read_bytes()

    identical = b1 == b2
    final_bytes = b2
    final_path = out_dir / "cache_sim_results.json"
    final_path.write_bytes(final_bytes)
    manifest_bytes = (in_dir / "input_manifest.json").read_bytes()

    det = {
        "run1_bytes": len(b1),
        "run2_bytes": len(b2),
        "run1_sha256": sha256_bytes(b1),
        "run2_sha256": sha256_bytes(b2),
        "two_fresh_subprocess_runs_byte_identical": identical,
        "final_output_file": final_path.name,
        "final_output_sha256": sha256_bytes(final_bytes),
        "input_manifest_sha256": sha256_bytes(manifest_bytes),
        "replay_py_sha256": sha256_bytes(REPLAY.read_bytes()),
        "python_version": sys.version.split()[0],
        "cross_check_note": "相同脚本与相同 input_manifest 输入下，跨机器比对应以 final_output_sha256 完全一致为准",
    }
    det_bytes = (json.dumps(det, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")
    (out_dir / "determinism_check.json").write_bytes(det_bytes)
    print(json.dumps(det, ensure_ascii=False))
    return 0 if identical else 2


if __name__ == "__main__":
    raise SystemExit(main())
