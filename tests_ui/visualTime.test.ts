import assert from "node:assert/strict";
import test from "node:test";
import { date, lasting, monday, period, readTime, stamp } from "../src/chat/visualTime.ts";

test("schedule times are shown in Beijing time", () => {
  assert.equal(stamp(readTime("2026-12-16T13:05:00+00:00")!), "12/16 21:05");
  assert.equal(stamp(readTime("2026-12-31T16:30:00Z")!), "1/1 00:30");
  assert.equal(stamp(readTime("2026-12-16 08:10")!), "12/16 08:10");
  assert.equal(stamp(readTime("2026-12-16T08:10:00+08:00")!), "12/16 08:10");
  assert.equal(readTime("下周"), null);
  assert.equal(date(monday(readTime("2026-12-06")!.at)), "11/30");
  assert.equal(date(monday(readTime("2026-12-07")!.at)), "12/7");
  const from = readTime("2026-12-16 08:10")!, to = readTime("2026-12-16 09:40")!;
  assert.equal(period(from, to), "12/16 08:10 – 09:40");
  assert.equal(lasting(from.at, to.at), "1.5 小时");
});
