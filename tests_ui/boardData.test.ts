import assert from 'node:assert/strict';
import test from 'node:test';
import {bars,cellSize,createBoard,falling,figures,groups,readPeriod,summaryText,type Period,type Summary} from '../src/chat/boardData.ts';

const summary=(period:Period='month'):Summary=>({period,title:'12 月',against:'上月同期',scope:'全公司',start:'2026-12-01',end:'2026-12-09',base_start:'2026-11-01',base_end:'2026-11-09',open:true,as_of:'2026-12-09T07:00:00+00:00',total:3_000_000,orders:150,people:12,base:{total:2_500_000,orders:125,people:0},departments:[{name:'示例一部',value:2_000_000,base:1_200_000},{name:'示例二部',value:1_000_000,base:1_300_000}]});
const days=[60,70,0,80,30,0,70,60,20].map((value,index)=>({start:`2026-12-0${index+1}`,end:`2026-12-0${index+1}`,value:value*1e4}));
const tick=()=>new Promise(resolve=>setTimeout(resolve));

test('the asked period loads first, the rest follow one by one',async()=>{
  const asked:string[]=[],open:(()=>void)[]=[];
  const board=createBoard('m1','',(async(path:string)=>{const query=new URLSearchParams(path.split('?')[1]);asked.push(`${query.get('period')}:${query.get('part')}`);await new Promise<void>(resolve=>open.push(resolve));return query.get('part')==='series'?{items:days}:summary(query.get('period') as Period);}) as never);
  const step=async()=>{open.shift()!();await tick();};
  board.start('quarter');board.start('quarter');
  assert.deepEqual(asked,['quarter:summary']);
  await step();
  assert.equal(board.read().quarter!.state,'loading');assert.ok(board.read().quarter!.summary,'总数先出来');
  await step();
  assert.equal(board.read().quarter!.state,'ready');assert.equal(board.read().month!.state,'loading');assert.equal(asked.at(-1),'month:summary');
  const early=board.load('month');assert.equal(asked.length,3,'提前点不会再查一次');
  await step();await step();await early;
  assert.equal(board.read().month!.state,'ready');
});
test('a failed period keeps the others and can be tried again',async()=>{
  let broken=true;
  const board=createBoard('m2','',(async(path:string)=>{if(path.includes('period=year')&&broken)throw new Error('上游超时');return path.includes('series')?{items:days}:summary();}) as never);
  await board.load('month');await board.load('year');
  assert.deepEqual([board.read().month!.state,board.read().year!.state,board.read().year!.error],['ready','failed','上游超时']);
  broken=false;await board.load('year');assert.equal(board.read().year!.state,'ready');
});
test('figures leave out what has no base and never divide by zero',()=>{
  const found=figures(summary());
  assert.deepEqual(found.map(item=>[item.key,item.value,item.change&&Math.round(item.change)]),[['total','300',20],['orders','150',20],['average','2.00',0],['people','12',null]]);
  assert.deepEqual(figures({...summary(),orders:null,people:null}).map(item=>item.key),['total']);
  assert.deepEqual(falling(summary().departments).map(row=>row.name),['示例二部']);
  assert.equal(readPeriod('上月'),'last_month');assert.equal(readPeriod('去年'),'month');
});
test('daily bars use round cells and mark the day still running',()=>{
  assert.deepEqual([800_000,430_000,9_000].map(cellSize),[100_000,100_000,2_000]);
  const plot=bars(summary(),days);
  assert.deepEqual(plot.bars.map(bar=>bar.cells),[6,7,0,8,3,0,7,6,2]);
  assert.deepEqual(plot.bars.map(bar=>bar.open).indexOf(true),8);
  assert.equal(plot.rows,8);
});
test('weekly totals follow Monday to Sunday and add up',()=>{
  const weeks=groups(summary(),days);
  assert.deepEqual(weeks.map(week=>week.name),['12 月 1–6 日','12 月 7–9 日']);
  assert.equal(weeks.reduce((sum,week)=>sum+week.value,0),days.reduce((sum,item)=>sum+item.value,0));
});
test('copied text carries the scope, the basis and every department',()=>{
  const copied=summaryText({...summary(),scope:'全公司'});
  assert.match(copied,/### 12 月销售看板（全公司）/);assert.match(copied,/\| 示例二部 \| 100 \| 130 \| −23\.1% \|/);assert.match(copied,/未扣退货；上月同期为 11 月 1–9 日/);assert.match(copied,/数据截至 12-09 15:00/);
});
test('compare_allowed=false strips all growth figures, table columns and copied percentages',()=>{
  const off={...summary(),compare_allowed:false,compare_reason:'销退关联水位非最新'};
  assert.ok(figures(off).every(item=>item.change===null));
  const copied=summaryText(off);
  assert.ok(!copied.includes('%')&&!copied.includes('变化'));
  assert.match(copied,/不输出跨期差额与增长率/);
  const on=summaryText({...off,compare_allowed:true});
  assert.ok(on.includes('变化'));
});
