import test from 'node:test';
import assert from 'node:assert/strict';
import {splitQuote,withQuote} from '../src/chat/quoted.ts';

test('引用和问题写在一起，显示时能原样拆开',()=>{
  const quote='第一行\n\n- 第二行',sent=withQuote(quote,'为什么？\n> 这行是我自己写的');
  assert.equal(sent,'> 第一行\n> \n> - 第二行\n\n为什么？\n> 这行是我自己写的');
  assert.deepEqual(splitQuote(sent),{quote,text:'为什么？\n> 这行是我自己写的',quoted:true,rest:''});
});
test('没有引用的话原样显示',()=>{
  for(const text of ['普通问题','> 只有引用没有问题','比较 a > b\n\n再看'])assert.deepEqual(splitQuote(text),{quote:'',text,quoted:false,rest:''});
});
test('接着做的事，附给 AI 看的上次结果不显示，修改时还能接回去',()=>{
  const rest='\n\n接着「客户名单」做。上次的结果：\n一共 12 家\n\n第二段';
  assert.deepEqual(splitQuote('按地区分一下'+rest),{quote:'接着「客户名单」做',text:'按地区分一下',quoted:false,rest});
});
