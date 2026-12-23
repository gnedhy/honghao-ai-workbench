import assert from 'node:assert/strict';
import test from 'node:test';
import {taskReminder} from '../src/tasks/taskFilters.ts';
import type {TaskItem} from '../src/types.ts';

const task=(status:string,extra={})=>({owner_id:'me',status,...extra}) as TaskItem;

test('counts own tasks that need handling and skips stopped, running and other people',()=>{
  const rows=[task('waiting'),task('review'),task('review',{plan_ready:true}),task('stopped'),task('running'),task('completed'),task('review',{owner_id:'other'})];
  assert.deepEqual(taskReminder(rows,'me'),{count:'3',tone:'warning',detail:'待跟进 2 · 待验收 1'});
});

test('hides at zero, turns red with failures and caps at 99+',()=>{
  assert.equal(taskReminder([task('stopped'),task('completed')],'me'),null);
  assert.deepEqual(taskReminder([task('failed')],'me'),{count:'1',tone:'error',detail:'待跟进 1'});
  assert.equal(taskReminder(Array.from({length:120},()=>task('review')),'me')?.count,'99+');
});
