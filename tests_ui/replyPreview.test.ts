import test from 'node:test';
import assert from 'node:assert/strict';
import {replyPreview} from '../src/chat/replyPreview.ts';

test('reply preview starts at the first useful sentence', () => {
  assert.equal(replyPreview('好的，我查了本月的订单数据。\n\n**整体情况**\n\n- 共有 6 家客户下降，其中 **3 家**降幅超过 20%\n- 主要集中在华东区域'), '共有 6 家客户下降，其中 3 家降幅超过 20%；主要集中在华东区域');
  assert.equal(replyPreview('## 结论\n主要原因如下：\n1. 原料涨价\n2. 换线变多'), '原料涨价；换线变多');
  assert.equal(replyPreview('好的，共有 6 家客户下降。'), '共有 6 家客户下降。', '开场白后面的结论要保留');
  assert.equal(replyPreview('我查到 6 家客户下降。'), '我查到 6 家客户下降。', '带数字的句子可能就是结论');
});

test('reply preview never goes blank when there is something to show', () => {
  assert.equal(replyPreview('好的。'), '好的。');
  assert.equal(replyPreview('我来帮你看一下。'), '我来帮你看一下。');
  assert.equal(replyPreview('```visual ocean\nroot = Text("x")\n```'), '以图表回复');
  assert.equal(replyPreview('| 客户 | 数量 |\n|---|---|\n| 甲 | 1 |'), '');
  assert.equal(replyPreview('```visual ocean\nroot = Card([next])\nnext = FollowUpBlock([FollowUpItem("缩短")])\n```'), '');
  assert.equal(replyPreview(''), '');
  assert.ok(replyPreview('很长的结论'.repeat(200)).length <= 120);
});
