import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileSeconds, ownerOf, planApi } from './api-plan.mjs';

const contract = JSON.parse(readFileSync('scripts/workbench-contracts.json', 'utf8'));
const config = JSON.parse(readFileSync('scripts/ci/api-impact.json', 'utf8'));
const testFiles = ['test_access_levels.py', 'test_airesults.py', 'test_airesults_ui.py', 'test_app_ui.py', 'test_chat.py', 'test_performance_budget.py',
  'test_postgres.py', 'test_procurement_ui.py', 'test_research_growth_load.py', 'test_research_ui.py', 'test_sales_calculator_ui.py', 'test_workbench_modes.py'];
const durations = { schema: 1, seconds: Object.fromEntries(testFiles.map(file => [`tests.${file.replace('.py', '')}::test_x`, 120])) };
const plan = (changes, event = 'pull_request') => planApi({ changes, event, contract, config, testFiles, durations });

test('files are owned by the workbench their name starts with; migrations and the rest are shared', () => {
  assert.equal(ownerOf('src/workbenches/AiresultsWorkbench.tsx', config.owners), 'airesults');
  assert.equal(ownerOf('api/airesults.py', config.owners), 'airesults');
  assert.equal(ownerOf('tests/test_sales_calculator_ui.py', config.owners), 'sales');
  assert.equal(ownerOf('scripts/check-airesults.mjs', config.owners), 'airesults');
  for (const file of ['api/migrations/postgresql/0059_airesults.sql', 'api/main.py', 'src/api.ts', 'package.json', 'uv.lock', '.github/workflows/frontend-checks.yml'])
    assert.equal(ownerOf(file, config.owners), null, file);
});

test('a workbench-only PR runs that workbench contract scope, plus the performance budget', () => {
  const result = plan(['src/workbenches/airesultsOverview.tsx', 'api/airesults.py', 'docs/business/x.md', 'docs/changes/a.json']);
  assert.equal(result.complete, false);
  assert.deepEqual(result.files, ['tests/test_access_levels.py', 'tests/test_airesults.py', 'tests/test_airesults_ui.py', 'tests/test_app_ui.py', 'tests/test_performance_budget.py', 'tests/test_postgres.py']);
  assert.deepEqual(result.touched, ['airesults']);
});

test('shared code runs everything except paused workbenches and full-only load tests', () => {
  const result = plan(['api/main.py', 'src/workbenches/airesultsOverview.tsx']);
  assert.ok(result.shared);
  assert.ok(!result.files.some(file => /procurement|research|sales/.test(file)), result.files.join());
  assert.ok(result.files.includes('tests/test_chat.py') && result.files.includes('tests/test_airesults.py'));
});

test('touching a paused workbench brings its own tests back (but never the full-only load test)', () => {
  const own = plan(['api/procurement_reads.py']);
  assert.ok(own.files.includes('tests/test_procurement_ui.py') && own.files.includes('tests/test_research_ui.py') && own.files.includes('tests/test_sales_calculator_ui.py'));
  assert.ok(!own.files.includes('tests/test_research_growth_load.py'));
  const mixed = plan(['api/main.py', 'src/workbenches/SalesWorkbench.tsx']);
  assert.ok(mixed.files.includes('tests/test_sales_calculator_ui.py') && !mixed.files.includes('tests/test_procurement_ui.py'));
});

test('main push, schedule and manual runs are the complete suite', () => {
  for (const event of ['push', 'schedule', 'workflow_dispatch']) {
    const result = plan(['src/workbenches/airesultsOverview.tsx'], event);
    assert.equal(result.complete, true);
    assert.deepEqual(result.files, []);
    assert.equal(result.count, testFiles.length);
  }
});

test('shard count follows recorded seconds and stays within the cap', () => {
  assert.equal(plan(['src/workbenches/airesultsOverview.tsx']).shards, 3); // 6 files x 120 s / 240 s
  assert.equal(plan([], 'push').shards, 6);
  const big = planApi({ changes: [], event: 'push', contract, config, testFiles, durations: { schema: 1, seconds: { 'tests.test_chat::test_x': 99999 } } });
  assert.equal(big.shards, config.maxShards);
  const none = planApi({ changes: ['api/main.py'], event: 'pull_request', contract, config, testFiles, durations: null });
  assert.ok(none.shards >= 1 && none.seconds > 0);
});

test('recorded seconds fold onto their file, including class-based tests', () => {
  assert.deepEqual(fileSeconds({ seconds: { 'tests.test_a::t': 2, 'tests.test_a.TestK::m': 3, 'tests.test_b::u': 1 } }), { 'test_a.py': 5, 'test_b.py': 1 });
});
