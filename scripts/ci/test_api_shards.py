"""API shards must cover every collected test exactly once and pass on only passed identities."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location("api_shards", Path(__file__).with_name("api-shards.py"))
shards = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shards)

NODEIDS = ["tests/test_a.py::test_slow", "tests/test_a.py::test_p[x-1]", "tests/test_a.py::test_p[合成-2]",
           "tests/test_b.py::TestK::test_m", "tests/test_b.py::test_new"]


def junit(cases, failure=None):
    body = "".join(f'<testcase classname="{c}" name="{n}" time="1.5"><system-out>PRIVATE_OUTPUT</system-out>'
                   + (f'<failure message="PRIVATE">trace</failure>' if (c, n) == failure else "") + "</testcase>" for c, n in cases)
    failures = 1 if failure else 0
    return f'<testsuites><testsuite name="pytest" tests="{len(cases)}" failures="{failures}" errors="0" skipped="0">{body}</testsuite></testsuites>'


class ShardBoundaries(unittest.TestCase):
    def test_every_nodeid_lands_in_exactly_one_shard_and_balances_by_duration(self):
        seconds = {"tests.test_a::test_slow": 100, "tests.test_a::test_p": 10, "tests.test_b.TestK::test_m": 5}
        for total in (1, 2, 3, 5):
            assigned = shards.assign(NODEIDS, seconds, total)
            flat = [nodeid for shard in assigned for nodeid in shard]
            self.assertEqual(sorted(flat), sorted(NODEIDS))
            self.assertEqual(assigned, shards.assign(list(NODEIDS), seconds, total))  # deterministic
        self.assertEqual(shards.assign(NODEIDS, seconds, 2)[0], ["tests/test_a.py::test_slow"])
        self.assertEqual(shards.junit_key("tests/test_b.py::TestK::test_m"), "tests.test_b.TestK::test_m")
        self.assertEqual(shards.junit_key("tests/test_a.py::test_p[a::b]"), "tests.test_a::test_p")

    def test_select_rejects_invalid_shards_and_writes_argument_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "c.json").write_text(json.dumps({"schema": 1, "count": len(NODEIDS), "nodeids": NODEIDS}), encoding="utf-8")
            (root / "d.json").write_text(json.dumps({"schema": 1, "seconds": {}}), encoding="utf-8")
            chosen = []
            for index in (1, 2):
                shards.select(root / "c.json", root / "d.json", f"{index}/2", root / "args.txt")
                chosen += (root / "args.txt").read_text(encoding="utf-8").splitlines()
            self.assertEqual(sorted(chosen), sorted(NODEIDS))
            for bad in ("0/2", "3/2", "1", "a/b", "1/33"):
                with self.assertRaises(ValueError):
                    shards.select(root / "c.json", root / "d.json", bad, root / "args.txt")
            with self.assertRaises(ValueError):
                shards.select(root / "c.json", root / "d.json", "6/6", root / "args.txt")

    def test_strip_keeps_identity_only_and_refuses_failures(self):
        cases = [("tests.test_a", "test_slow"), ("tests.test_a", "test_p[合成-2]")]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "raw.xml").write_text(junit(cases), encoding="utf-8")
            self.assertEqual(shards.strip(root / "raw.xml", root / "out.xml"), 2)
            text = (root / "out.xml").read_text(encoding="utf-8")
            self.assertNotIn("PRIVATE", text)
            self.assertIn("test_p[合成-2]", text)
            (root / "raw.xml").write_text(junit(cases, failure=cases[0]), encoding="utf-8")
            with self.assertRaises(ValueError):
                shards.strip(root / "raw.xml", root / "out.xml")

    def test_merge_rejects_duplicate_execution(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "1.xml").write_text(junit([("tests.test_a", "test_slow")]), encoding="utf-8")
            (root / "2.xml").write_text(junit([("tests.test_b", "test_new")]), encoding="utf-8")
            self.assertEqual(shards.merge([root / "1.xml", root / "2.xml"], root / "all.xml"), 2)
            merged = ET.parse(root / "all.xml").getroot()
            self.assertEqual(merged.find("testsuite").get("tests"), "2")
            with self.assertRaises(ValueError):
                shards.merge([root / "1.xml", root / "1.xml"], root / "all.xml")

    def test_plan_restricts_selection_and_fixes_the_shard_total(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "c.json").write_text(json.dumps({"schema": 1, "count": len(NODEIDS), "nodeids": NODEIDS}), encoding="utf-8")
            (root / "d.json").write_text(json.dumps({"schema": 1, "seconds": {}}), encoding="utf-8")
            (root / "p.json").write_text(json.dumps({"schema": 1, "complete": False, "files": ["tests/test_b.py"], "shards": 1}), encoding="utf-8")
            shards.select(root / "c.json", root / "d.json", "1/1", root / "args.txt", root / "p.json")
            self.assertEqual((root / "args.txt").read_text(encoding="utf-8").splitlines(), ["tests/test_b.py::TestK::test_m", "tests/test_b.py::test_new"])
            with self.assertRaises(ValueError):  # shard total must match the plan
                shards.select(root / "c.json", root / "d.json", "1/2", root / "args.txt", root / "p.json")
            (root / "p.json").write_text(json.dumps({"schema": 1, "complete": False, "files": ["tests/test_gone.py"], "shards": 1}), encoding="utf-8")
            with self.assertRaises(ValueError):  # planned files must exist in the collection
                shards.select(root / "c.json", root / "d.json", "1/1", root / "args.txt", root / "p.json")

    def test_only_browser_failures_get_one_retry_and_it_must_pass(self):
        ids = ["tests/test_a.py::test_browser_flow", "tests/test_a.py::test_plain"]
        cases = [("tests.test_a", "test_browser_flow"), ("tests.test_a", "test_plain")]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "c.json").write_text(json.dumps({"schema": 1, "count": 2, "nodeids": ids}), encoding="utf-8")
            (root / "raw.xml").write_text(junit(cases, failure=cases[0]), encoding="utf-8")
            self.assertEqual(shards.failures(root / "raw.xml", root / "c.json", root / "again.txt"), 1)
            self.assertEqual((root / "again.txt").read_text(encoding="utf-8"), "tests/test_a.py::test_browser_flow\n")
            (root / "retry.xml").write_text(junit(cases[:1]), encoding="utf-8")
            self.assertEqual(shards.strip(root / "raw.xml", root / "out.xml", root / "retry.xml"), 2)
            (root / "retry.xml").write_text(junit(cases[:1], failure=cases[0]), encoding="utf-8")
            with self.assertRaises(ValueError):  # the retry failed too
                shards.strip(root / "raw.xml", root / "out.xml", root / "retry.xml")
            (root / "retry.xml").write_text(junit(cases), encoding="utf-8")
            with self.assertRaises(ValueError):  # the retry may re-run only the failed tests
                shards.strip(root / "raw.xml", root / "out.xml", root / "retry.xml")
            (root / "raw.xml").write_text(junit(cases, failure=cases[1]), encoding="utf-8")
            with self.assertRaises(ValueError):  # a non-browser failure is never retried
                shards.failures(root / "raw.xml", root / "c.json", root / "again.txt")

    def test_durations_record_mean_seconds_per_function(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            body = ('<testcase classname="tests.test_a" name="test_p[1]" time="2"/><testcase classname="tests.test_a" name="test_p[2]" time="4"/>'
                    '<testcase classname="tests.test_b.TestK" name="test_m" time="1.25"/>')
            (root / "all.xml").write_text(f'<testsuites><testsuite tests="3" failures="0" errors="0" skipped="0">{body}</testsuite></testsuites>', encoding="utf-8")
            self.assertEqual(shards.durations(root / "all.xml", root / "d.json", "unit"), 2)
            recorded = json.loads((root / "d.json").read_text(encoding="utf-8"))
            self.assertEqual(recorded["seconds"], {"tests.test_a::test_p": 3.0, "tests.test_b.TestK::test_m": 1.2})
            self.assertEqual(recorded["seconds"]["tests.test_a::test_p"], shards.assign(["tests/test_a.py::test_p[1]"], recorded["seconds"], 1) and 3.0)


if __name__ == "__main__":
    unittest.main()
