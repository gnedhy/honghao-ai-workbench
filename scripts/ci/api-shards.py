"""Split the API suite across CI runners and recombine their passed results.

select: deterministically assign every collected nodeid to exactly one shard,
        balancing by recorded durations (stale or missing durations only affect balance).
strip:  keep only passed test identities/timings from one shard's JUnit file.
merge:  combine stripped shard files into one JUnit file for check-api-execution.py,
        which still compares the union against the full fresh collection.
"""
from __future__ import annotations

import argparse
import heapq
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

DEFAULT_SECONDS = 1.0


def junit_key(nodeid: str) -> str:
    """The JUnit classname::name of a nodeid, without parameters (as check-api-execution.py derives it)."""
    file, tail = nodeid.split("::", 1)
    parts = tail.partition("[")[0].split("::")
    return ".".join([file.removesuffix(".py").replace("/", "."), *parts[:-1]]) + "::" + parts[-1]


def assign(nodeids: list[str], seconds: dict[str, float], total: int) -> list[list[str]]:
    if total < 1:
        raise ValueError("Shard total must be positive")
    if not nodeids or len(set(nodeids)) != len(nodeids):
        raise ValueError("Collection is empty or contains duplicate nodeids")
    order = {nodeid: index for index, nodeid in enumerate(nodeids)}
    weighted = sorted(nodeids, key=lambda nodeid: (-seconds.get(junit_key(nodeid), DEFAULT_SECONDS), order[nodeid]))
    heap = [(0.0, shard) for shard in range(total)]
    shards: list[list[str]] = [[] for _ in range(total)]
    for nodeid in weighted:  # Longest first onto the least-loaded shard.
        load, shard = heapq.heappop(heap)
        shards[shard].append(nodeid)
        heapq.heappush(heap, (load + seconds.get(junit_key(nodeid), DEFAULT_SECONDS), shard))
    return [sorted(shard, key=order.__getitem__) for shard in shards]


def parse_shard(value: str) -> tuple[int, int]:
    index, _, total = value.partition("/")
    if not (index.isdigit() and total.isdigit()) or not 1 <= int(index) <= int(total) <= 32:
        raise ValueError("Shard must be written as i/n with 1 <= i <= n <= 32")
    return int(index), int(total)


def select(collection: Path, durations: Path, shard: str, output: Path) -> int:
    index, total = parse_shard(shard)
    data = json.loads(collection.read_text(encoding="utf-8"))
    nodeids = data.get("nodeids") if isinstance(data, dict) else None
    if data.get("schema") != 1 or not isinstance(nodeids, list) or any(not isinstance(item, str) or "::" not in item or "\n" in item for item in nodeids):
        raise ValueError("Invalid current API collection")
    recorded = json.loads(durations.read_text(encoding="utf-8"))
    if recorded.get("schema") != 1 or not isinstance(recorded.get("seconds"), dict):
        raise ValueError("Invalid duration record")
    selected = assign(nodeids, recorded["seconds"], total)[index - 1]
    if not selected:
        raise ValueError("Shard selected no API tests; lower the shard count")
    # One nodeid per line, read back by pytest as an @argument file.
    output.write_text("".join(nodeid + "\n" for nodeid in selected), encoding="utf-8")
    return len(selected)


def _passed_cases(root: ET.Element) -> list[ET.Element]:
    suites = [root] if root.tag == "testsuite" else list(root.iter("testsuite"))
    if root.tag not in {"testsuites", "testsuite"} or not suites:
        raise ValueError("Invalid JUnit root")
    for suite in suites:
        for field in ("errors", "failures", "skipped"):
            if int(suite.get(field, "-1")) != 0:
                raise ValueError(f"Shard execution contains {field}")
    cases = list(root.iter("testcase"))
    if any(child.tag in {"error", "failure", "skipped"} for case in cases for child in case):
        raise ValueError("Shard testcase did not pass")
    if sum(int(suite.get("tests", "-1")) for suite in suites) != len(cases) or not cases:
        raise ValueError("Shard JUnit count does not match its cases")
    return cases


def _write(cases: list[tuple[str, str, str]], output: Path) -> None:
    suites = ET.Element("testsuites")
    suite = ET.SubElement(suites, "testsuite", name="pytest", tests=str(len(cases)), failures="0", errors="0", skipped="0")
    for classname, name, time in cases:
        ET.SubElement(suite, "testcase", classname=classname, name=name, time=time)
    output.parent.mkdir(parents=True, exist_ok=True)
    ET.ElementTree(suites).write(output, encoding="utf-8", xml_declaration=True)


def strip(junit: Path, output: Path) -> int:
    # Only identities and timings leave the runner; captured output and tracebacks stay behind.
    cases = [(case.get("classname", ""), case.get("name", ""), str(float(case.get("time", "0"))))
             for case in _passed_cases(ET.parse(junit).getroot())]
    _write(cases, output)
    return len(cases)


def merge(inputs: list[Path], output: Path) -> int:
    if not inputs:
        raise ValueError("No shard results to merge")
    cases, seen = [], set()
    for path in inputs:
        for case in _passed_cases(ET.parse(path).getroot()):
            key = (case.get("classname", ""), case.get("name", ""))
            if key in seen:
                raise ValueError(f"API test ran in more than one shard: {key}")
            seen.add(key)
            cases.append((*key, str(float(case.get("time", "0")))))
    _write(cases, output)
    return len(cases)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    chosen = commands.add_parser("select")
    chosen.add_argument("--collection", type=Path, required=True)
    chosen.add_argument("--durations", type=Path, required=True)
    chosen.add_argument("--shard", required=True)
    chosen.add_argument("--output", type=Path, required=True)
    stripped = commands.add_parser("strip")
    stripped.add_argument("--junit", type=Path, required=True)
    stripped.add_argument("--output", type=Path, required=True)
    merged = commands.add_parser("merge")
    merged.add_argument("--output", type=Path, required=True)
    merged.add_argument("inputs", type=Path, nargs="+")
    args = parser.parse_args(argv)
    try:
        if args.command == "select":
            print(f"API shard {args.shard}: {select(args.collection, args.durations, args.shard, args.output)} tests selected")
        elif args.command == "strip":
            print(f"API shard result kept {strip(args.junit, args.output)} passed tests")
        else:
            print(f"API shard results merged: {merge(sorted(args.inputs), args.output)} passed tests")
        return 0
    except (OSError, ValueError, TypeError, AttributeError, ET.ParseError) as error:
        print(f"API shard step failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
