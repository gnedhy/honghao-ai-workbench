import assert from 'node:assert/strict';
import { dirname, delimiter } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { scopeFiles } from './check-workbench-contracts.mjs';
import { acquireVerificationLock } from './verification-lock.mjs';

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
assert.ok(nodeMajor === 24 && nodeMinor >= 16, 'Use Node.js 24.16+ (24.x); Node 24.15 has a Windows TCP stack corruption bug.');
const { values } = parseArgs({ options: { scope: { type: 'string', default: 'all' }, 'base-ref': { type: 'string', default: 'origin/main' }, part: { type: 'string', default: 'all' }, 'api-shard': { type: 'string' }, 'api-plan': { type: 'string' } } });
const scope = values.scope;
// CI splits the complete gate across runners: part=checks runs everything except the API suite;
// part=api runs one --api-shard i/n of it. scripts/ci/api-shards.py merge plus check-api-execution.py
// then require the union of all shards to equal the fresh collection. Local runs keep part=all.
const part = values.part;
assert.ok(['all', 'checks', 'api'].includes(part), '--part must be all, checks or api');
assert.ok((part === 'api') === Boolean(values['api-shard']), '--api-shard is required with, and only with, --part api');
assert.ok(!values['api-plan'] || part === 'api', '--api-plan only applies to --part api');
assert.ok(part === 'all' || scope === 'all', 'Split CI parts only cover the complete scope');
assert.ok(process.env.npm_execpath, 'Run via npm run verify');
const base = values['base-ref'];
const baseline = spawnSync('git', ['rev-parse', '--verify', '--end-of-options', base + '^{commit}'], { encoding: 'utf8' });
assert.equal(baseline.status, 0, 'Verification requires an existing comparison commit; fetch origin/main or pass --base-ref');
const release = acquireVerificationLock('.scratch/verify', scope);
process.once('exit', release);
process.once('SIGINT', () => process.exit(130));
process.once('SIGTERM', () => process.exit(143));
const started = performance.now();
const environment = { ...process.env, PATH: dirname(process.execPath) + delimiter + process.env.PATH, PYTHONUTF8: '1', UV_LOCKED: '1' };
delete environment.PYTEST_ADDOPTS; // Collection and execution must share the same unfiltered scope.
delete environment.W4_QUOTE_ONLY; // A complete gate must include W2 recovery, regardless of local debug filters.
delete environment.W8_RED; // W8 original-source reproduction is never a gate.
delete environment.W7_RED; // Original-component reproduction cannot replace the current candidate in a gate.
function attempt(command, args) {
  const begin = performance.now();
  console.log(`\nRUN ${[command, ...args].join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit', env: environment });
  if (result.error) throw result.error;
  if (result.status === 0) console.log(`PASS stage ${(performance.now() - begin).toFixed(0)} ms`);
  return result.status;
}
function run(command, args) {
  const status = attempt(command, args);
  if (status !== 0) process.exit(status || 1);
}
const npm = (script, args = []) => run(process.execPath, [process.env.npm_execpath, 'run', script, ...(args.length ? ['--', ...args] : [])]);
const files = readdirSync('tests').filter(file => file.startsWith('test_') && file.endsWith('.py'));
const contract = JSON.parse(readFileSync('scripts/workbench-contracts.json', 'utf8'));
const apiFiles = scopeFiles(contract, scope, files);
npm('test:count', ['--base-ref', base, '--output', '.scratch/verify/collection.json']);
if (part === 'api') {
  const [index] = values['api-shard'].split('/');
  const selection = `.scratch/verify/api-shard-${index}.txt`, raw = `.scratch/verify/all/api-shard-${index}.raw.xml`;
  rmSync(raw, { force: true });
  rmSync('.scratch/performance-budget/api.json', { force: true });
  mkdirSync('.scratch/t', { recursive: true });
  const shards = ['--cache-dir', '.uv-cache', 'run', '--locked', 'python', 'scripts/ci/api-shards.py'];
  // CI hands every shard the run's plan (selected files, shard total, the durations used to balance them).
  const plan = values['api-plan'], durations = plan && existsSync(`${plan}/durations.json`) ? `${plan}/durations.json` : 'scripts/ci/api-durations.json';
  run('uv', [...shards, 'select', '--collection', '.scratch/verify/collection.json', '--durations', durations, '--shard', values['api-shard'], '--output', selection, ...(plan ? ['--plan', `${plan}/plan.json`] : [])]);
  const pytest = (list, junit) => attempt(process.execPath, [process.env.npm_execpath, 'run', 'test:api', '--', '-o', 'addopts=', '-q', '@' + list, '--basetemp', '.scratch/t/v', '--junitxml', junit]);
  let retry = null;
  if (pytest(selection, raw) !== 0) {
    // Real-browser tests get exactly one retry; anything else fails the shard. A retried pass is reported, never silent.
    const again = `.scratch/verify/api-shard-${index}.retry.txt`;
    retry = `.scratch/verify/all/api-shard-${index}.retry.raw.xml`;
    rmSync(retry, { force: true });
    run('uv', [...shards, 'failures', '--junit', raw, '--collection', '.scratch/verify/collection.json', '--output', again]);
    if (pytest(again, retry) !== 0) process.exit(1);
    const flaky = readFileSync(again, 'utf8').trim().split('\n');
    for (const nodeid of flaky) console.log(`::warning title=浏览器测试重试后才通过::${nodeid}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### 重试后才通过的浏览器测试（分片 ${index}）\n${flaky.map(id => `- \`${id}\``).join('\n')}\n`);
  }
  run('uv', [...shards, 'strip', '--junit', raw, ...(retry ? ['--retry', retry] : []), '--output', `.scratch/verify/all/api-shard-${index}.xml`]);
  console.log(`PASS verify API shard ${values['api-shard']}; ${(performance.now() - started).toFixed(0)} ms`);
  process.exit(0);
}
npm('check:regression', ['--base-ref', base]);
npm('check:extensions', ['--base-ref', base]);
run('uv', ['--cache-dir', '.uv-cache', 'run', '--locked', 'python', 'scripts/check-operations-contracts.py']);
npm('check:frontend');
npm('test:frontend');
npm('test:browser'); // Shared controls: retain all small mounted-consumer checks.
for (const kind of scope === 'frontend' ? ['bundle', 'browser'] : ['bundle', 'browser', 'api']) rmSync(`.scratch/performance-budget/${kind}.json`, { force: true });
npm('build', ['--outDir', `.scratch/verify/${scope}/dist`, '--manifest']);
npm('check:performance:bundle', ['--dist', `.scratch/verify/${scope}/dist`, '--base-ref', base]);
npm('check:performance:browser');
npm('check:performance:results', ['--scope', 'frontend']);
npm('security:check');
if (scope !== 'frontend' && part === 'all') {
  const junit = `.scratch/verify/${scope}/api-results.xml`;
  rmSync(junit, { force: true }); // An old successful report cannot satisfy this execution.
  mkdirSync('.scratch/t', { recursive: true });
  // Snapshot copies add native context paths; keep their Windows prefix short.
  npm('test:api', ['-o', 'addopts=', '-q', ...apiFiles, '--basetemp', '.scratch/t/v', '--junitxml', junit]);
  run('uv', ['--cache-dir', '.uv-cache', 'run', '--locked', 'python', 'scripts/check-api-execution.py', '--collection', '.scratch/verify/collection.json', '--junit', junit, '--files', ...apiFiles]);
  npm('check:performance:results');
}
console.log(`PASS verify scope=${scope}${part === 'all' ? '' : ' part=' + part}; ${(performance.now() - started).toFixed(0)} ms`);
if (part === 'checks') console.log('The API suite runs in CI shards; the api-gate job merges them against this collection.');
if (scope !== 'all') console.log('This scoped result does not replace the complete submission gate: npm run verify');
