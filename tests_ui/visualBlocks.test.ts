import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,readdirSync} from 'node:fs';
import {actionMessage,apart,cleanProps,hasBoard,onlyFollowUps,safeLink,segments,toCopy} from '../src/chat/visualBlocks.ts';
import {loadingText} from '../src/chat/messagePresentation.ts';

const reply='合计 24 万元。\n```visual forest\nroot = Card([a])\na = CardHeader("本月费用")\n```';

test('text and visual parts keep their order and theme',()=>{
  const parts=segments(reply+'\n后记');
  assert.deepEqual(parts.map(part=>part.kind),['text','visual','text']);
  assert.deepEqual(parts[1],{kind:'visual',theme:'forest',source:'root = Card([a])\na = CardHeader("本月费用")'});
  assert.deepEqual(segments('普通回复'),[{kind:'text',text:'普通回复'}]);
  assert.equal(segments('```visual pink\nroot = Card([])\n```')[0].kind,'visual');
});
test('a block still being written is already visual, never raw code',()=>{
  for(const text of ['```visual','```visual ocean','```visual ocean\nroot = Card([a'])assert.deepEqual(segments(text).map(part=>part.kind),['visual'],text);
  assert.equal(loadingText(reply),'合计 24 万元。');
});
test('a visual example inside another code block stays text',()=>{
  assert.deepEqual(segments('~~~md\n```visual ocean\nroot = Card([])\n```\n~~~').map(part=>part.kind),['text']);
});
test('copy converts visuals and works before the component library is loaded',()=>{
  assert.equal(toCopy(reply,()=>'### 本月费用'),'合计 24 万元。\n\n### 本月费用');
  assert.equal(toCopy(reply,null),'合计 24 万元。');
});
test('notes the model writes after the follow-up buttons stay hidden',()=>{
  const asks='```visual ocean\nroot = Card([next])\nnext = FollowUpBlock([FollowUpItem("本月还有哪些")])\n```';
  const leaked='你名下有 1 件任务。\n\n'+asks+'\n\nWait—can I handle it? Use follow-ups I can handle.'+asks;
  for(let end=leaked.indexOf('Wait')+1;end<=leaked.length;end++)assert.deepEqual(segments(leaked.slice(0,end)).map(part=>part.kind),['text','visual']);
  assert.deepEqual(segments(asks+'\n补一句：都没过期。').map(part=>part.kind),['visual','text']);
});
test('only the first set of follow-up buttons is shown',()=>{
  const ask=(name:string)=>`root = Card([${name}])\n${name} = FollowUpBlock([FollowUpItem("谁超期最多")])`,block=(source:string)=>'```visual ocean\n'+source+'\n```';
  const shown=apart(segments('结论。\n'+block('root = Card([head, next])\nhead = CardHeader("超期任务")\nnext = FollowUpBlock([FollowUpItem("谁超期最多")])')+'\n'+block(ask('next2'))));
  assert.deepEqual(shown.map(part=>part.kind==='text'?'text':onlyFollowUps(part.source)?'asks':'visual'),['text','visual','asks']);
});
test('submitted form values become a readable message',()=>{
  const state={报名:{姓名:{value:'张三',componentType:'Input'},场次:{value:['上午','下午']},需要:{value:{午餐:true,停车:false}},备注:{value:''}},别的:{x:{value:1}}};
  assert.equal(actionMessage('提交','报名',state),'提交\n- 姓名：张三\n- 场次：上午、下午\n- 需要：午餐');
  assert.equal(actionMessage(' 看趋势 '),'看趋势');
});
test('visuals cannot load outside images or open unsafe links',()=>{
  const props={items:[{image:{src:'https://evil.example/a.png?q=secret',alt:'x'}},{bgImageSrc:'https://upload.wikimedia.org/a.jpg'}],text:'![x](https://evil.example/b.png)'};
  assert.deepEqual(cleanProps(props),{items:[{image:{src:undefined,alt:'x'}},{bgImageSrc:'https://upload.wikimedia.org/a.jpg'}],text:'[x](https://evil.example/b.png)'});
  const same={a:['b',{c:1}]};assert.equal(cleanProps(same),same);
  assert.equal(safeLink('javascript:alert(1)'),null);assert.equal(safeLink('/api/logout'),null);assert.equal(safeLink('https://a.com/x'),'https://a.com/x');
});
test('a block with only follow-up buttons is told apart from a visual and never copied',()=>{
  const source='root = Card([next])\nnext = FollowUpBlock([FollowUpItem("解释 Table(列) 的写法"), FollowUpItem("缩短到 100 字")])';
  for(const part of ['','root = ','root = Card([','root = Card([next])\nnext = FollowUpBlock([FollowUpItem("缩短',source])assert.ok(onlyFollowUps(part),part);
  for(const part of ['root = Card([a])\na = CardHeader("费用")','root = Card([kpis, next])\nkpis = Kpis([','root = "文字"'])assert.ok(!onlyFollowUps(part),part);
  assert.equal(toCopy('译文。\n```visual ocean\n'+source+'\n```',()=>'不该出现'),'译文。');
});
test('chart class names are not used by any other page',()=>{
  // 页面样式按需加载且不卸载：重名时，先打开过的页面会改乱聊天里的图表
  const names=(file:string)=>new Set(readFileSync(new URL('../src/'+file,import.meta.url),'utf8').replace(/\/\*[\s\S]*?\*\//g,'').match(/\.[a-z][\w-]*(?=[^{}]*\{)/g));
  const own=[...names('chat/ReplyVisual.css'),...names('chat/ReplyPanels.css')].filter(name=>name.startsWith('.vz-'));
  assert.ok(own.length>40);
  const others=readdirSync(new URL('../src/',import.meta.url),{recursive:true,encoding:'utf8'}).map(file=>file.replaceAll('\\','/')).filter(file=>file.endsWith('.css')&&!/^chat\/Reply(?:Visual|Image|Panels)\.css$/.test(file));
  for(const file of others){const used=names(file);assert.deepEqual(own.filter(name=>used.has(name)),[],file);}
});
test('only a real board swaps the image button for full screen',()=>{
  const block=(line:string)=>segments('```visual ocean\nroot = Card([a])\na = '+line+'\n```');
  assert.equal(hasBoard(block('SalesBoard("month")')),true);
  assert.equal(hasBoard(block('Board("今日发货", "day", [])')),true);
  assert.equal(hasBoard(block('TextContent("Board( 是看板")')),false);
  assert.equal(hasBoard(block('Dashboard("x")')),false);
});

test('图表写了却没放进 root，按先后补到标题后面',async()=>{
  const {placed}=await import('../src/chat/visualBlocks.ts');
  const source=['root = Card([head, trend, table, next])','head = CardHeader("销量, [对比]")','trend = InlineHeader("走势")','line = LineChart(["Q1"], [Series("line", [1])])','table = InlineHeader("同比")','tbl = Table([Col("季度", ["Q1"])])','next = FollowUpBlock([ask])','ask = FollowUpItem("为什么")'].join('\n');
  assert.equal(placed(source).split('\n')[0],'root = Card([head, trend, line, table, tbl, next])');
  const whole=source.replace('trend, table, next','trend, line, table, tbl, next');
  assert.equal(placed(whole),whole);
});
