import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {markdownPlugins} from '../src/chat/markdownPlugins.ts';

const cases=[
  ['table','| 物料 | 金额 |\n| :--- | ---: |\n| A | 2059.00 |\n| B | 267.67 |','<table>'],
  ['task list','- [x] 已核对\n- [ ] 待确认','type="checkbox"'],
  ['strikethrough','~~旧金额~~ 新金额','<del>旧金额</del>'],
  ['autolinks','https://example.com www.example.com test@example.com','href="https://example.com"'],
  ['footnotes','金额说明[^1]\n\n[^1]: 合成演示。','data-footnotes'],
  ['code and unsafe links','```python\nprint(71*29)\n```\n\n[链接](javascript:alert%281%29)\n\n<script>alert(1)</script>','language-python'],
];
function preserves(source,expected){
    const before=renderToStaticMarkup(createElement(Markdown,{remarkPlugins:[remarkGfm],children:source}));
    const after=renderToStaticMarkup(createElement(Markdown,{remarkPlugins:markdownPlugins,children:source}));
    assert.equal(after,before);
    assert.ok(after.includes(expected));
    assert.ok(!after.includes('href="javascript:'));
    assert.ok(!after.includes('<script>'));
}

test('reading-only GFM preserves table',()=>preserves(...cases[0].slice(1)));
test('reading-only GFM preserves task list',()=>preserves(...cases[1].slice(1)));
test('reading-only GFM preserves strikethrough',()=>preserves(...cases[2].slice(1)));
test('reading-only GFM preserves autolinks',()=>preserves(...cases[3].slice(1)));
test('reading-only GFM preserves footnotes',()=>preserves(...cases[4].slice(1)));
test('reading-only GFM preserves code and unsafe links',()=>preserves(...cases[5].slice(1)));
