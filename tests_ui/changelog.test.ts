import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {authorIds, mergedAt, ordered, type ChangelogEntry} from '../src/components/changelogOrder.ts';

const entries: ChangelogEntry[] = JSON.parse(readFileSync(new URL('../src/components/changelog.json', import.meta.url), 'utf8'));

test('changelog days hold PR groups with a title and at least one change', () => {
  const dates = entries.map(entry => entry.date);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'days run newest first');
  const prs = entries.flatMap(entry => [...new Set(entry.groups.flatMap(group => group.pr ?? []))]);
  assert.equal(new Set(prs).size, prs.length, 'each PR belongs to one day');
  for (const entry of entries) {
    assert.ok(entry.groups.length, entry.date);
    for (const group of entry.groups) {
      assert.ok(group.title.trim(), entry.date);
      assert.ok(group.pr === undefined || Number.isInteger(group.pr), group.title);
      assert.equal(group.merged_at, undefined, 'merge times come from git at build time');
      assert.ok(group.items.length && group.items.every(item => item[0]?.trim()), group.title);
    }
  }
});

test('each update day since 1.0.0 carries its own version, newest matching the package', () => {
  const current = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const versions = entries.filter(entry => entry.date >= '2026-12-16').map(entry => entry.version);
  assert.equal(versions[0], current);
  assert.equal(versions.at(-1), '1.0.0');
  assert.ok(versions.every(Boolean), 'no day without a version');
  assert.equal(new Set(versions).size, versions.length);
});

test('groups order by merge time with unmerged first and old records last', () => {
  const groups = [
    {title: 'old', items: [['a']]},
    {pr: 1, title: 'early', items: [['a']], merged_at: '2026-12-21T09:00:00+08:00'},
    {pr: 3, title: 'open', items: [['a']]},
    {pr: 2, title: 'late', items: [['a']], merged_at: '2026-12-21T16:11:04+08:00'},
  ];
  assert.deepEqual(ordered(groups).map(group => group.title), ['open', 'late', 'early', 'old']);
});

test('merge time shows Beijing time, with the date when merged on another day', () => {
  assert.equal(mergedAt('2026-12-21T08:11:04Z', '2026-12-21'), '16:11');
  assert.equal(mergedAt('2026-12-19T16:11:00Z', '2026-12-19'), '12-20 00:11');
});

test('changelog resolves distinct PR authors in one request', () => {
  const day = entries.find(entry => entry.groups.some(g => g.pr === 207))!;
  const author = (pr:number) => day.groups.find(g => g.pr === pr)?.by;
  assert.ok(author(207) && author(206));
  assert.notEqual(author(207), author(206));
  assert.deepEqual(authorIds([{...day,groups:[]}, {...day,groups:[
    {title:'one',items:[],by:'a'}, {title:'two',items:[],by:'b',dev:'c'},
    {title:'three',items:[],by:'a'}, {title:'unknown',items:[]},
  ]}]), ['a','b','c']);
});
