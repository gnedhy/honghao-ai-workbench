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


if __name__ == "__main__":
    unittest.main()
