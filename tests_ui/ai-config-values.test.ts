import test from 'node:test';
import assert from 'node:assert/strict';
import {aiAmountError, axisDays, cumulative, daySegments, duration, elapsedSeconds, limit, rate, sampleCost, spent, ticks, tokens, yuan} from '../src/components/aiConfigValues.ts';

test('AI amount validation preserves decimal strings and enforces server bounds', () => {
  assert.equal(aiAmountError('', 1e9, true), '');
  assert.ok(aiAmountError('', 1e4, false));
  assert.equal(aiAmountError('25.123456789012', 1e9, true), '');
  assert.ok(aiAmountError('25.1234567890123', 1e9, true));
  assert.equal(aiAmountError('1e-12', 1e4, false), '');
  assert.equal(aiAmountError('.5', 1e4, false), '');
  assert.ok(aiAmountError('1e-13', 1e4, false));
  assert.ok(aiAmountError('10001', 1e4, false));
  assert.ok(aiAmountError('1000000001', 1e9, true));
  assert.ok(aiAmountError('-1', 1e9, true));
  assert.ok(aiAmountError('Infinity', 1e9, true));
});

test('amounts, limits, rates and tokens read the way the page shows them', () => {
  assert.equal(yuan('312.456'), '¥312.46');
  assert.equal(yuan(386.6, 0), '¥387');
  assert.equal(limit('500.00'), '500');
  assert.equal(rate('0.040'), '0.04');
  assert.equal(spent({cost_cny: '1.5', pending_cny: '0.25'}), 1.75);
  assert.deepEqual([999, 12345, 91_200_000, 17_000_000, 416_000_000].map(tokens), ['999', '1.2 万', '9,120 万', '1,700 万', '4.16 亿']);
});

test('run durations use the snapshot time and handle missing or future dates', () => {
  const readAt = Date.parse('2026-10-14T04:10:00Z');
  assert.equal(elapsedSeconds('2026-10-14T04:08:55Z', readAt), 65);
  assert.equal(elapsedSeconds('2026-10-14T04:10:01Z', readAt), 0);
  assert.equal(elapsedSeconds(null, readAt), null);
  assert.equal(elapsedSeconds('invalid', readAt), null);
  assert.deepEqual([38, 65, 3725].map(duration), ['38 秒', '1 分 05 秒', '1 小时 02 分']);
});

test('the month curve fills quiet days and keeps axis labels apart', () => {
  assert.deepEqual(cumulative([{day: 2, value: 3}, {day: 4, value: 1}], 5), [0, 3, 3, 4, 4]);
  assert.deepEqual(axisDays(25, 31).map(item => item.label), ['1 日', '5 日', '10 日', '15 日', '20 日', '今天', '31 日']);
  assert.deepEqual(axisDays(1, 30).map(item => item.label), ['今天', '5 日', '10 日', '15 日', '20 日', '25 日', '30 日']);
  assert.deepEqual(axisDays(31, 31).at(-1), {day: 31, label: '今天'});
  assert.deepEqual(ticks(416e6), [2e8, 4e8]);
  assert.deepEqual(ticks(0), []);
});

test('price periods and the sample conversation follow the current rates', () => {
  assert.deepEqual(daySegments([]), [{start: 0, end: 1440, peak: false}]);
  assert.deepEqual(daySegments([[540, 720], [840, 1080]]).map(item => [item.start, item.end, item.peak]), [[0, 540, false], [540, 720, true], [720, 840, false], [840, 1080, true], [1080, 1440, false]]);
  assert.equal(sampleCost({input: '2', cache: '0.04', output: '8'}).total.toFixed(4), '0.0128');
  assert.equal(sampleCost({input: '', cache: '', output: ''}).total, 0);
});
