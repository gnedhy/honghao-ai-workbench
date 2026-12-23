import assert from 'node:assert/strict';
import test from 'node:test';
import {groupSteps,groupSummary,type RunStep} from '../src/chat/runSteps.ts';

let seq=0;
const tool=(text:string,id?:string):RunStep=>({seq:++seq,kind:'tool',text,id});
const message=(id:string):RunStep=>({seq:++seq,kind:'message',text:'说明',id});

test('连续的同类步骤合成一组，说明文字和别的动作会隔开',()=>{
  const groups=groupSteps([tool('已准备技能'),message('m1'),tool('已查询业务数据','q1'),tool('业务查询未完成','q2'),tool('已查询业务数据','q3'),
    message('note-q4'),{seq:++seq,kind:'status',id:'query-q4',text:'正在查询业绩数据'},tool('已搜索网页'),tool('已读取网页'),tool('已执行命令')]);
  assert.deepEqual(groups.map(group=>group.items.length),[1,1,3,1,1,2,1]);
  assert.equal(groups[4].key,'q4');
  assert.deepEqual(groupSummary(groups[2]),{text:'已查询业务数据',total:3,failed:1});
  assert.deepEqual(groupSummary(groups[5]),{text:'已查阅网页',total:2,failed:0});
});

test('全部失败时直接说未完成，不重复次数',()=>{
  const [group]=groupSteps([tool('业务查询未完成'),tool('业务查询未完成')]);
  assert.deepEqual(groupSummary(group),{text:'业务查询未完成',total:2,failed:0});
});
