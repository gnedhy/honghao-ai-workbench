import assert from 'node:assert/strict';
import test from 'node:test';
import {foundNote,groupSteps,groupSummary,type RunStep} from '../src/chat/runSteps.ts';

let seq=0;
const tool=(text:string,id?:string):RunStep=>({seq:++seq,kind:'tool',text,id});
const message=(id:string):RunStep=>({seq:++seq,kind:'message',text:'说明',id});

test('连续的同类步骤合成一组，AI 的说明和别的动作会隔开',()=>{
  const groups=groupSteps([tool('已准备技能'),message('m1'),tool('已查询业务数据','q1'),tool('业务查询未完成','q2'),tool('已查询业务数据','q3'),
    message('note-q4'),{seq:++seq,kind:'status',id:'query-q4',text:'正在查询业绩数据'},tool('已搜索网页'),tool('已读取网页'),tool('已执行命令')]);
  assert.deepEqual(groups.map(group=>group.items.length),[1,1,4,2,1]);
  assert.deepEqual(groups[2].notes.map(note=>note.id),['note-q4']);
  assert.deepEqual(groupSummary(groups[2]),{text:'已查询业务数据',total:4,failed:1});
  assert.deepEqual(groupSummary(groups[3]),{text:'已查阅网页',total:2,failed:0});
});

test('聊天里每次查询前后的说明不打断合并，行的编号保持不变',()=>{
  const steps=[message('note-q1'),tool('已查询业务数据','q1'),{...message('note-q1-found'),text:'查到 12 条拜访记录。'},message('note-q2'),{seq:++seq,kind:'status',id:'query-q2',text:'正在查询业绩数据'} as RunStep];
  const [group,...rest]=groupSteps(steps);
  assert.equal(rest.length,0);assert.equal(group.key,'q1');
  assert.equal(groupSummary(group).total,2);assert.equal(group.notes.length,3);
  assert.equal(foundNote(group,group.items[0]),'查到 12 条拜访记录');assert.equal(foundNote(group,group.items[1]),undefined);
});

test('全部失败时直接说未完成，不重复次数',()=>{
  const [group]=groupSteps([tool('业务查询未完成'),tool('业务查询未完成')]);
  assert.deepEqual(groupSummary(group),{text:'业务查询未完成',total:2,failed:0});
});
