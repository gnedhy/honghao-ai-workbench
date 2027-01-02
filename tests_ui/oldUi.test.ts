import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error 检查脚本没有类型
import {leakFindings,motionFindings,oldUiFindings} from '../scripts/check-old-ui.mjs';
// @ts-expect-error 检查脚本没有类型
import {commentFindings} from '../scripts/check-comments.mjs';

test('换掉的旧东西一出现就报出来',()=>{
  for(const text of ['<button>问 AI</button>',"import {Bell} from 'lucide-react';","import {SegmentedControl} from './SegmentedControl';",'transition:opacity var(--motion-fast)',"toast('保存失败，请重试')"])assert.equal(oldUiFindings({'src/a.tsx':text}).length>0,true,text);
  assert.equal(oldUiFindings({'src/a.css':'.a{color:rgb(var(--c-primary))}'}).length,1);
});
test('正常写法不误报',()=>{
  assert.deepEqual(oldUiFindings({'src/a.tsx':"toast('没有读出来，再试一次');\nconst a='没读到官方价，先用上次的单价';"}),[]);
  assert.deepEqual(leakFindings({'src/a.css':'.a :is(button, input):focus{color:red}\n@media (max-width:1px){.b{top:0}}\n@keyframes x{from{top:0}to{top:1px}}'}),[]);
});
test('用了没有定义的动画名会报出来',()=>{
  assert.equal(motionFindings({'src/a.css':'.a{animation:spin 1s linear infinite}'}).length,1);
  assert.deepEqual(motionFindings({'src/a.css':'.a{animation:turn .8s var(--x, ease) both, none}','src/b.css':'@keyframes turn{to{rotate:1turn}}'}),[]);
});
test('页面样式里开头没有类名的选择器会漏到别的页面',()=>{
  assert.equal(leakFindings({'src/a.css':'.a, button{color:red}'}).length,1);
});
test('注释里会过时的说法报出来，引号里的文字和网址不算',()=>{
  const bad={'a.ts':'// 照样机','b.ts':'/* 第 2 批\n再做 */','c.py':'x = 1  # 2026-12-15 确认','d.css':'.a{top:0} /* 2.0 的样式 */','e.py':'"""H05 的接口"""'};
  for(const [file,text] of Object.entries(bad))assert.equal(commentFindings({[file]:text}).length,1,file);
  assert.deepEqual(commentFindings({'a.ts':"const a='第 2 批',b='http://x/#样机';// 先排队，免得重复提交",'b.py':'color = "#FFF"  # 北京时间'}),[]);
});
