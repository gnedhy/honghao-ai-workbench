import assert from 'node:assert/strict';
import test from 'node:test';
import {retry} from '../src/chat/retry.ts';

test('a download that fails once is tried again',async()=>{
  let calls=0;
  assert.equal(await retry(async()=>{calls+=1;if(calls<2)throw new Error('offline');return 'ok';},2,1),'ok');
  assert.equal(calls,2);
});

test('a download that keeps failing is reported after the last try',async()=>{
  let calls=0;
  await assert.rejects(retry(async()=>{calls+=1;throw new Error('offline');},2,1),/offline/);
  assert.equal(calls,3);
});
