import assert from 'node:assert/strict';
import test from 'node:test';
import {memoryText,previewLines} from '../src/personalization/previewText.ts';

test('settings preview keeps only the body text of a markdown document',()=>{
  assert.deepEqual(previewLines('v1\n\n## 使用习惯\n\n- **先说结论**，再给[依据](https://example.com)\n- 数字用 `表格`\n\n---\n1. 单位写 kg_day'),['先说结论，再给依据','数字用 表格']);
  assert.deepEqual(previewLines('1. 单位写 kg_day'),['单位写 kg_day']);
  assert.deepEqual(previewLines('| 项目 | 要求 |\n| --- | --- |\n| 语气 | 简短 |'),['项目 要求','语气 简短']);
  assert.deepEqual(previewLines('# 只有标题\n\n## 还是标题'),[]);
  assert.deepEqual(previewLines('产量 3 * 4 * 5，a_b_c'),['产量 3 * 4 * 5，a_b_c']);
});

test('AI 整理的记忆不露出版本号和英文标题，硬换行接回一句', () => {
  assert.equal(memoryText('v1\n\n## User Profile\n- 使用中文交流；已见任务均为\n  一般信息咨询\n- 用 Excel\n  and CSV\n\n## 自定标题\n第一段\n\n第二段'),
    '\n## 关于你\n- 使用中文交流；已见任务均为一般信息咨询\n- 用 Excel and CSV\n\n## 自定标题\n第一段\n\n第二段');
  assert.equal(memoryText('```\na\nb\n```\n| a | b |\n| - | - |'), '```\na\nb\n```\n| a | b |\n| - | - |');
});
