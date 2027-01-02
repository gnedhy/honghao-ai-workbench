import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'rolldown/parseAst';

export function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node);
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach(value => walk(value, visit));
    else if (child && typeof child === 'object') walk(child, visit);
  }
}

const ast = (file, text) => parseAst(text, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' }, file);
const group = (file, policy) => {
  const name = path.posix.basename(file).toLowerCase();
  return policy.entries.map(entry => path.posix.basename(entry).replace(/Workbench\.tsx$/, '').toLowerCase()).sort((a, b) => b.length - a.length).find(prefix => name.startsWith(prefix));
};

export function dependencyFindings(sources, policy) {
  const findings = [], graph = new Map();
  for (const [file, text] of Object.entries(sources)) {
    const edges = new Set(); graph.set(file, edges);
    walk(ast(file, text), node => {
      if (!['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression', 'TSImportType'].includes(node.type)) return;
      const source = node.source ?? node.argument;
      if (!source) return;
      if (typeof source.value !== 'string') {
        findings.push(`${file}: computed module import cannot be checked`); return;
      }
      const specifier = source.value;
      if (specifier.startsWith('@/')) { findings.push(`${file}: undeclared alias ${specifier}`); return; }
      if (!specifier.startsWith('.') && !specifier.startsWith('/src/')) return;
      if (/\.(css|svg|png|jpg|json)(\?raw)?$/.test(specifier)) return; // Assets are checked by the unchanged build gate.
      const base = path.posix.normalize(specifier.startsWith('/src/') ? specifier.slice(1) : path.posix.join(path.posix.dirname(file), specifier));
      const target = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(candidate => Object.hasOwn(sources, candidate));
      if (!target) { findings.push(`${file}: unresolved local module ${specifier}`); return; }
      edges.add(target); // Type imports also participate in architectural cycles.
      if (target === 'src/components/AirIcon.tsx' && !['src/components/appIcons.tsx', 'src/components/NavIcon.tsx'].includes(file)) findings.push(`${file}: workbench icons come from src/components/appIcons.tsx`);
      const names = node.type === 'TSImportType' ? [node.qualifier?.name ?? '*'] : node.specifiers?.map(row => row.type === 'ImportDefaultSpecifier' ? 'default' : row.type === 'ImportNamespaceSpecifier' ? '*' : row.imported?.name ?? row.imported?.value ?? row.local?.name ?? '*') ?? ['*'];
      const businessComponent = Object.hasOwn(policy.businessComponents, target);
      if (file.startsWith('src/components/') && !Object.hasOwn(policy.businessComponents, file)
        && (target === 'src/api.ts' || target.startsWith('src/screens/') || target.startsWith('src/workbenches/') || businessComponent)) {
        findings.push(`${file}: shared control depends on business implementation ${target}`);
      }
      if (target.startsWith('src/workbenches/')) {
        const sameModule = group(file, policy) && group(file, policy) === group(target, policy) && file.startsWith('src/workbenches/');
        const entry = file === 'src/workbenches/WorkbenchModuleSlot.tsx' && policy.entries.includes(target);
        const shell = file === 'src/screens/WorkbenchScreen.tsx' && target === 'src/workbenches/WorkbenchModuleSlot.tsx' && names.every(name => name === 'WorkbenchModuleSlot');
        const exception = policy.compatibility.find(row => row.from === file && row.to === target && names.every(name => row.symbols.includes(name)));
        if (!sameModule && !entry && !shell && !exception) findings.push(`${file}: unapproved internal import ${target} (${names.join(', ')})`);
      }
    });
  }
  const restricted = file => file === 'src/api.ts' || file.startsWith('src/screens/') || file.startsWith('src/workbenches/') || Object.hasOwn(policy.businessComponents, file);
  for (const file of graph.keys()) {
    if (!file.startsWith('src/components/') || Object.hasOwn(policy.businessComponents, file)) continue;
    const seen = new Set();
    const inspect = (target, trail) => {
      if (seen.has(target)) return;
      seen.add(target);
      if (target !== file && restricted(target)) { findings.push(`${file}: shared control reaches business implementation ${[...trail, target].join(' -> ')}`); return; }
      walk(ast(target, sources[target]), node => {
        if (node.type === 'CallExpression' && (node.callee.name === 'fetch' || node.callee.property?.name === 'fetch')
          || node.type === 'NewExpression' && ['XMLHttpRequest', 'WebSocket'].includes(node.callee.name)) findings.push(`${file}: shared control reaches network request in ${target}; requests belong in the business layer`);
      });
      for (const edge of graph.get(target)) inspect(edge, [...trail, target]);
    };
    inspect(file, []);
  }
  const complete = new Set();
  const visit = (file, stack) => {
    if (stack.includes(file)) { findings.push(`dependency cycle: ${[...stack.slice(stack.indexOf(file)), file].join(' -> ')}`); return; }
    if (complete.has(file)) return;
    for (const target of graph.get(file) ?? []) visit(target, [...stack, file]);
    complete.add(file);
  };
  for (const file of graph.keys()) visit(file, []);
  return [...new Set(findings)].sort();
}

export function reactDiagnostics(files) {
  const result = spawnSync(process.execPath, ['node_modules/oxlint/bin/oxlint', '--config', '.oxlintrc.json', '--format', 'json', '--no-ignore', ...files], { encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.ok(result.status === 0 || result.status === 1, result.stderr || 'React checker did not complete');
  const output = JSON.parse(result.stdout);
  assert.equal(output.number_of_files, files.length, 'React checker must examine every supplied file');
  assert.equal(output.number_of_rules, 4, 'React rule set changed; review the check and its negative tests');
  assert.ok(Array.isArray(output.diagnostics));
  return output.diagnostics;
}

/** 样式括号不配对时浏览器不报错，只是后面整段失效。 */
export function styleFindings(sources) {
  return Object.entries(sources).flatMap(([file, text]) => {
    let depth = 0;
    for (const mark of text.replace(/\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'/g, '').match(/[{}]/g) ?? []) if ((depth += mark === '{' ? 1 : -1) < 0) break;
    return depth ? [`${file}: unbalanced braces; rules after the break are silently ignored`] : [];
  });
}

function main() {
  const policy = JSON.parse(readFileSync('scripts/frontend-boundaries.json', 'utf8'));
  for (const row of [...Object.values(policy.businessComponents), ...policy.compatibility]) assert.ok(row.reason && row.maintainer && row.removeWhen);
  const files = readdirSync('src', { recursive: true }).filter(file => /\.tsx?$/.test(file)).map(file => 'src/' + file.replaceAll('\\', '/')).sort();
  const sources = Object.fromEntries(files.map(file => [file, readFileSync(file, 'utf8')]));
  const findings = dependencyFindings(sources, policy);
  const styles = readdirSync('src', { recursive: true }).filter(file => file.endsWith('.css')).map(file => 'src/' + file.replaceAll('\\', '/'));
  findings.push(...styleFindings(Object.fromEntries(styles.map(file => [file, readFileSync(file, 'utf8')]))));
  for (const [file, text] of Object.entries(sources)) if (/(?:\/\/|\/\*)\s*(?:oxlint|eslint)-disable/.test(text)) findings.push(`${file}: inline lint suppression requires explicit review, not a hidden exception`);
  for (const row of reactDiagnostics(files)) findings.push(`${row.filename.replaceAll('\\', '/')}:${row.labels?.[0]?.span.line ?? '?'}: React violation: ${row.code}: ${row.message}`);
  if (findings.length) { console.error(findings.join('\n')); process.exitCode = 1; }
  else console.log(`PASS frontend quality: ${files.length} modules; no React rule violations, dependency cycles or boundary violations`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
