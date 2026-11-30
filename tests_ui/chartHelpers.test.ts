import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {chartHelpers} from '../scripts/chart-helpers.mjs';

test('production chart helpers share only byte-identical complete families', async () => {
  const require=createRequire(import.meta.url);
  const file=require.resolve('recharts').replace(/[\\/]lib[\\/]index\.js$/, '/es6/cartesian/CartesianAxis.js');
  const source=readFileSync(file,'utf8');
  const transformed=chartHelpers.transform(source,file);
  assert.ok(transformed.startsWith('import {'));
  assert.equal(chartHelpers.transform(source,'/src/Chart.js'),undefined);
  const different=source.replace('function _toPrimitive(t, r) {','function _toPrimitive(t, r) { /* changed */');
  assert.ok(chartHelpers.transform(different,file).includes('function _objectSpread('));
  const shared=chartHelpers.load(chartHelpers.resolveId('virtual:recharts-babel-helpers'));
  const helpers=await import('data:text/javascript;base64,'+Buffer.from(shared).toString('base64'));
  const key=Symbol('visible');
  assert.deepEqual(helpers._objectWithoutProperties({a:1,[key]:2},['a']),{[key]:2});
  assert.deepEqual(helpers._objectSpread({}, {a:1,[key]:2}),{a:1,[key]:2});
  assert.deepEqual(helpers._slicedToArray(new Set([1,2,3]),2),[1,2]);
  assert.deepEqual(helpers._extends({}, {a:1}),{a:1});
});
