import assert from 'node:assert/strict';
import test from 'node:test';
import {expand,expandSheet,weight} from '../scripts/expand-is.ts';

test('最右边的 :is 拆成一项一条，权重不变',()=>{
  assert.deepEqual(expand(':is(.a, .b)'),['.a','.b']);
  assert.deepEqual(expand('.p > :is(.a, .b):hover'),['.p > .a:hover','.p > .b:hover']);
  assert.deepEqual(expand(':is(.a, .b > summary)'),['.a:not(_)','.b > summary']);
  for(const text of [':is(.a, .b > summary)',':root :is(.a, .b.c):not(#_)','.p :is(.x .y, button)',':is(.a:is(.c, .d), .b)'])
    for(const one of expand(text))assert.deepEqual(weight(one),weight(text),`${text} → ${one}`);
});
test('拆了含义会变的，留着外壳',()=>{
  assert.deepEqual(expand('.p :is(.x .y, .z .w)'),['.p :is(.x .y)','.p :is(.z .w)']);
  assert.deepEqual(expand(':where(.a, .b)'),[':where(.a)',':where(.b)']);
  assert.deepEqual(expand('.a:is(.b, .c)'),['.a:is(.b, .c)']);
  assert.deepEqual(expand(':is(.a, .b) svg'),[':is(.a, .b) svg']);
});
test('只去掉没打包的组件的规则，动画里的百分比不动',()=>{
  assert.equal(expandSheet('.x-a{top:0}.b,.x-c{top:1px}@media print{.x-d{top:0}}@keyframes k{0%,50%{top:0}}',['.x-']),'.b{top:1px}@keyframes k{0%,50%{top:0}}');
});
