import assert from 'node:assert/strict';
import test from 'node:test';
import {previewLines} from '../src/personalization/previewText.ts';

test('settings preview keeps only the body text of a markdown document',()=>{
  assert.deepEqual(previewLines('v1\n\n## 使用习惯\n\n- **先说结论**，再给[依据](https://example.com)\n- 数字用 `表格`\n\n---\n1. 单位写 kg_day'),['先说结论，再给依据','数字用 表格']);
  assert.deepEqual(previewLines('1. 单位写 kg_day'),['单位写 kg_day']);
  assert.deepEqual(previewLines('| 项目 | 要求 |\n| --- | --- |\n| 语气 | 简短 |'),['项目 要求','语气 简短']);
  assert.deepEqual(previewLines('# 只有标题\n\n## 还是标题'),[]);
  assert.deepEqual(previewLines('产量 3 * 4 * 5，a_b_c'),['产量 3 * 4 * 5，a_b_c']);
});
