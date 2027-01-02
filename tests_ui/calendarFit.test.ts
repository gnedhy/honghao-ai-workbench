import assert from 'node:assert/strict';
import test from 'node:test';
import {calendarFit} from '../src/workbenches/calendarFit.ts';

const at=(room:number,height:number,large:boolean)=>calendarFit(room,height,false,5,large);

test('日历放大后哪边有空就占哪边，都占满时不给放大',()=>{
  const small=at(1380,1135,false),large=at(1380,1135,true);
  assert.ok(small.can&&!small.wide&&large.wide&&large.row>small.row);
  assert.deepEqual([at(1140,1135,true).wide,at(1140,1135,true).row>at(1140,1135,false).row],[false,true]);
  assert.equal(at(920,546,true).can,false);
});
