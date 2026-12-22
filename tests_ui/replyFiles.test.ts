import assert from 'node:assert/strict';
import test from 'node:test';
import {outputPath} from '../src/chat/replyFiles.ts';

test('links into the task outputs folder resolve to the file path',()=>{
  assert.equal(outputPath('/opt/app/runs/1/outputs/%E7%A4%BA%E4%BE%8B.pptx'),'示例.pptx');
  assert.equal(outputPath('outputs/示例.md'),'示例.md');
  assert.equal(outputPath('./outputs/sub/a.csv#L3'),'sub/a.csv');
  assert.equal(outputPath('outputs/完成100%.md'),'完成100%.md');
});
test('web addresses, anchors and in-app links are left alone',()=>{
  for(const href of ['https://example.com/outputs/a.md','//example.com/outputs/a.md','mailto:a@example.com','#outputs/a','/api/ai-files/1/download','myoutputs/a.md'])assert.equal(outputPath(href),null,href);
});
