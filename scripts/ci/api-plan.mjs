// Plan the CI API suite for one run: which test files, and how many shards.
// PR: tests follow what changed (workbench-contracts apiPatterns for workbench-only changes; everything
// except paused workbenches' own tests when shared code changed). main push, schedule and manual runs: all.
// The plan is computed once in the scope job and handed to every shard and to api-gate as an artifact,
// so all jobs of a run agree even if the recorded durations change meanwhile.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { scopeFiles } from '../check-workbench-contracts.mjs';

const UNKNOWN_FILE_SECONDS = 30; // New test files without recorded timings still get a fair share.
const ignored = file => /^docs\//.test(file) || /\.md$/i.test(file) || /^\.impeccable\//.test(file);

/** Which workbench owns a changed file; null when it is shared code (or outside any workbench). */
export function ownerOf(file, owners) {
  if (!/^(api|src|scripts|tests|tests_ui)\//.test(file) || /^api\/migrations\//.test(file)) return null;
  const name = file.split('/').pop().toLowerCase().replace(/^(test_|check-)/, '');
  for (const [id, prefix] of Object.entries(owners)) if (name.startsWith(prefix.toLowerCase())) return id;
  return null;
}

/** Recorded seconds per test file, from junit keys like "tests.test_x::name" or "tests.test_x.TestK::name". */
export function fileSeconds(durations) {
  const total = {};
  for (const [key, value] of Object.entries(durations?.seconds ?? {})) {
    const [, module] = key.split('::')[0].split('.');
    if (module) total[module + '.py'] = (total[module + '.py'] ?? 0) + Number(value || 0);
  }
  return total;
}

export function planApi({ changes, event, contract, config, testFiles, durations }) {
  const all = [...testFiles].sort();
  const owners = config.owners, paused = new Set(config.paused.workbenches);
  const pausedOwn = file => { const owner = ownerOf('tests/' + file, owners); return owner && paused.has(owner) ? owner : null; };
  let files, touched = [], shared = true, reason;
  if (event !== 'pull_request') {
    files = all; reason = `${event || 'manual'}: complete suite`;
  } else {
    const relevant = changes.filter(file => !ignored(file));
    touched = [...new Set(relevant.map(file => ownerOf(file, owners)).filter(Boolean))].sort();
    shared = relevant.length === 0 || relevant.some(file => ownerOf(file, owners) === null);
    if (!shared) {
      files = [...new Set(touched.flatMap(id => scopeFiles(contract, id, all).map(path => path.slice('tests/'.length))))];
      reason = `workbench-only change (${touched.join(', ')}): their contract API scopes`;
    } else {
      files = all.filter(file => { const owner = pausedOwn(file); return !owner || touched.includes(owner); });
      reason = 'shared code changed: everything except paused workbenches not touched here';
    }
    const fullOnly = new Set(config.fullOnly.files);
    files = files.filter(file => !fullOnly.has(file));
    for (const file of config.always) if (all.includes(file) && !files.includes(file)) files.push(file);
  }
  files = [...new Set(files)].sort();
  if (!files.length) throw new Error('API plan selected no test files');
  const recorded = fileSeconds(durations);
  const seconds = Math.round(files.reduce((sum, file) => sum + (recorded[file] ?? UNKNOWN_FILE_SECONDS), 0));
  const shards = Math.max(1, Math.min(config.maxShards, files.length, Math.ceil(seconds / config.shardSeconds)));
  const complete = files.length === all.length;
  return { schema: 1, complete, files: complete ? [] : files.map(file => 'tests/' + file), count: files.length, total: all.length, seconds, shards, touched, shared, reason };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { durations: { type: 'string', default: 'scripts/ci/api-durations.json' }, output: { type: 'string', default: '.scratch/api-plan' } } });
  const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const event = process.env.GITHUB_EVENT_NAME ?? 'pull_request';
  const base = process.env.QUALITY_BASE_REF ?? 'origin/main';
  let changes = [];
  if (event === 'pull_request') {
    git(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]);
    changes = git(['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--']).split('\0').filter(Boolean);
  }
  const plan = planApi({
    changes, event,
    contract: JSON.parse(readFileSync('scripts/workbench-contracts.json', 'utf8')),
    config: JSON.parse(readFileSync('scripts/ci/api-impact.json', 'utf8')),
    testFiles: readdirSync('tests').filter(file => file.startsWith('test_') && file.endsWith('.py')),
    durations: existsSync(values.durations) ? JSON.parse(readFileSync(values.durations, 'utf8')) : null,
  });
  mkdirSync(values.output, { recursive: true });
  writeFileSync(`${values.output}/plan.json`, JSON.stringify(plan, null, 2) + '\n');
  if (existsSync(values.durations) && values.durations !== `${values.output}/durations.json`) writeFileSync(`${values.output}/durations.json`, readFileSync(values.durations));
  console.log(`API plan: ${plan.complete ? 'complete suite' : `${plan.count}/${plan.total} files`}, ~${Math.round(plan.seconds / 60)} min serial, ${plan.shards} shards; ${plan.reason}`);
  if (!plan.complete) console.log(plan.files.join('\n'));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `api_shards=${JSON.stringify(Array.from({ length: plan.shards }, (_, i) => i + 1))}\napi_shard_total=${plan.shards}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### API 测试计划\n${plan.reason}\n\n${plan.complete ? '全量' : `${plan.count}/${plan.total} 个测试文件`}，约 ${Math.round(plan.seconds / 60)} 分钟，${plan.shards} 个分片。\n`);
}
