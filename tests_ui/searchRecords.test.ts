import test from 'node:test';
import assert from 'node:assert/strict';
import {searchRecords} from '../src/chat/searchRecords.ts';

test('global search reads library files with the workspace actor and keeps exact versions',async t=>{
  const signal=new AbortController().signal;
  t.mock.method(globalThis,'fetch',async(path:string,init:RequestInit)=>{
    assert.equal(init.signal,signal);assert.equal((init.headers as Record<string,string>)['X-Workspace-Actor'],'reader');
    const url=new URL(path,'http://localhost');
    assert.equal(url.pathname,'/api/ai-files');assert.equal(url.searchParams.get('q'),'CF & 1');assert.equal(url.searchParams.get('limit'),'5');
    return Response.json([{id:'f-v1',path:'CF & 1.docx',version:1}]);
  });
  const result=await searchRecords('CF & 1',true,'reader',signal);
  assert.equal(result.error,'');assert.equal(result.rows.length,1);assert.equal(result.rows[0].file?.id,'f-v1');
});

test('search skips files when the library is off and reports only real failures',async t=>{
  assert.deepEqual(await searchRecords('a',false,'reader',new AbortController().signal),{rows:[],error:''});
  t.mock.method(globalThis,'fetch',async()=>new Response('{}',{status:403}));
  assert.deepEqual(await searchRecords('a',true,'reader',new AbortController().signal),{rows:[],error:''});
  t.mock.method(globalThis,'fetch',async()=>new Response('{}',{status:503}));
  assert.equal((await searchRecords('a',true,'reader',new AbortController().signal)).error,'资料库读取失败，请重新搜索。');
});

test('aborted searches do not report errors as failed reads',async t=>{
  const controller=new AbortController();
  t.mock.method(globalThis,'fetch',async()=>{controller.abort();throw new DOMException('Cancelled','AbortError');});
  assert.deepEqual(await searchRecords('a',true,'reader',controller.signal),{rows:[],error:''});
});
