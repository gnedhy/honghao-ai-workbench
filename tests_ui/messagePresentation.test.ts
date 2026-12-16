import assert from 'node:assert/strict';
import test from 'node:test';
import {messageText} from '../src/chat/messagePresentation.ts';

test('workbench display hides only the outer context and never mutates execution input',()=>{
 for(const title of ['原料价格管理','产品成本计算','产品报价管理','AI成果共享']){
  const question='CF007B 的行情价是多少？\n\n请保留我的段落。';
  const content=`当前工作台：${title} / 看板\n\n${question}`;
  const message={role:'user' as const,content};
  assert.equal(messageText(message),question);
  assert.equal(message.content,content);
  assert.equal(messageText({...message,role:'assistant'}),content);
  assert.equal(messageText({...message,role:'tool'}),content);
 }
});
test('ordinary text, quoted context and incomplete prefixes remain intact',()=>{
 for(const content of ['普通问题','请解释\n当前工作台：原料价格管理 / 采购看板\n\n这段话','当前工作台：我的页面\n\n问题','当前工作台：原料价格管理 / 采购看板','当前工作台：原料价格管理 / 采购看板\n问题'])assert.equal(messageText({role:'user',content}),content);
 const question='当前工作台：产品成本计算 / 研发看板\n\n这是我的引用';
 assert.equal(messageText({role:'user',content:'当前工作台：原料价格管理 / 采购看板\n\n'+question}),question);
});
