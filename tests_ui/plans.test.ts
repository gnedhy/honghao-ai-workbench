import assert from 'node:assert/strict';
import test from 'node:test';
import {besidesPlan,EXECUTE_PLAN,planMarks,planParts} from '../src/chat/plans.ts';
import type {ConversationMessage} from '../src/types.ts';

test('plan title comes from its heading and falls back without losing text',()=>{
  assert.deepEqual(planParts('\n# **季度**分析计划\n\n## 概要\n核对数据'),{title:'季度分析计划',body:'## 概要\n核对数据'});
  assert.deepEqual(planParts('1. 查询\n2. 汇总'),{title:'执行计划',body:'1. 查询\n2. 汇总'});
});

test('reply keeps words around the plan and never hides an unmatched reply',()=>{
  assert.equal(besidesPlan('先说明一下。\n\n# 计划\n步骤\n\n请确认。','# 计划\n步骤\n'),'先说明一下。\n\n请确认。');
  assert.equal(besidesPlan('# 计划\n步骤','# 计划\n步骤'),'');
  assert.equal(besidesPlan('别的内容','# 计划'),null);
});

test('versions count up while revising and restart after execution',()=>{
  const user=(content:string,execution_mode='plan')=>({role:'user',content,execution_mode});
  const plan=(run_id:string)=>({role:'assistant',run_id,plan:'# 计划',content:'# 计划'});
  const rows=[user('做分析'),plan('a'),user('改第二步'),plan('b'),user(EXECUTE_PLAN,'default'),{role:'assistant',run_id:'c',content:'完成'},user('再来'),plan('d')] as unknown as ConversationMessage[];
  const {marks,next}=planMarks(rows);
  assert.deepEqual([...marks],[['a',{version:1,state:'已调整'}],['b',{version:2,state:'已执行'}],['d',{version:1,state:null}]]);
  assert.equal(next,2);
});
