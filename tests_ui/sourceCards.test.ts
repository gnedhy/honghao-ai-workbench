import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scopeText,sourceCards} from '../src/chat/sourceCards.ts';

const source=(subject:string,records='',coverage='complete',scope='crm')=>({scope,title:scope==='crm'?'CRM':'MES',subject,records,coverage,queried_at:'2026-12-01T02:00:00Z',price_dates:[],units:[],basis:'',complete:true,inherited:false}) as any;

test('同一系统一张卡片，同类查询合成一行，目录不算来源',()=>{
  const cards=sourceCards({state:'complete',references:[{url:'https://example.com/a',title:'样例网页',site:'example.com'}],sources:[
    source('可查内容目录'),source('业绩数据','示例部门 · 2026-11-01 至 2026-11-30'),source('业绩数据','示例部门 · 2026-12-01 至 2026-12-23','partial'),
    source('拜访记录','','empty'),source('设备产出记录','','complete','mes')]});
  assert.deepEqual(cards.map(card=>[card.title,card.lines.map(line=>line.name)]),[['CRM',['业绩数据','拜访记录']],['MES',['设备产出记录']],['网页',['样例网页']]]);
  assert.deepEqual(cards[0].lines[0],{name:'业绩数据',count:2,state:'1 次只查了一部分',warn:true,scope:'示例部门 · 2026-11-01 至 2026-11-30、2026-12-01 至 2026-12-23'});
  assert.deepEqual([cards[0].lines[1].state,cards[0].lines[1].warn],['没有匹配记录',false]);
  assert.deepEqual(sourceCards({state:'complete',sources:[source('可查内容目录')]}),[]);
});
test('日期段多了写起止和段数，对象多了写个数',()=>{
  assert.equal(scopeText(['甲 · 2026-10-01 至 2026-10-31','乙 · 2026-08-01 至 2026-08-31','丙 · 2026-12-01 至 2026-12-23']),'甲、乙 等 3 项 · 2026-08-01 至 2026-12-23，分 3 段');
  assert.equal(scopeText(['甲','甲','']),'甲');
});
