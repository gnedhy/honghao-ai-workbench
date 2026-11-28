import test from 'node:test';
import assert from 'node:assert/strict';
import {searchRecords} from '../src/chat/searchRecords.ts';

test('global search uses existing filtered reads and preserves exact file versions and decimal values',async t=>{
  const signal=new AbortController().signal,seen:string[]=[];
  t.mock.method(globalThis,'fetch',async(path:string,init:RequestInit)=>{
    assert.equal(init.signal,signal);assert.equal((init.headers as Record<string,string>)['X-Workspace-Actor'],'reader');
    const url=new URL(path,'http://localhost');seen.push(url.pathname);
    if(url.pathname==='/api/ai-files'){
      assert.equal(url.searchParams.get('q'),'CF & 1');assert.equal(url.searchParams.get('limit'),'5');
      return Response.json([{id:'f-v1',path:'CF & 1.docx',version:1}]);
    }
    assert.equal(url.searchParams.get('page_size'),'5');
    if(url.pathname.includes('procurement')){
      assert.equal(JSON.parse(url.searchParams.get('filters')!).search,'CF & 1');
      return Response.json({materials:[{id:'m',code:'CF',unit:'kg',published_price:'0',inventory_price:null}]});
    }
    assert.equal(url.searchParams.get('search'),'CF & 1');
    const row={id:'p',name:'CF',latest_cost:'18.74727171209583269884777422',inventory_cost:null};
    return Response.json(url.pathname.includes('research')?{items:[row]}:{products:[row]});
  });
  const result=await searchRecords('CF & 1',['procurement','research','sales','unknown'],true,'reader',signal);
  assert.equal(seen.length,4);assert.equal(result.rows.length,4);assert.equal(result.error,'');
  assert.equal(result.rows.find(r=>r.kind==='file')?.file?.id,'f-v1');
  assert.match(result.rows.find(r=>r.id==='procurement:m')!.meta,/行情价 0 元\/kg · 库存价 未记录/);
  assert.match(result.rows.find(r=>r.id==='research:p')!.meta,/18\.74727171209583269884777422/);
});

test('search only requests enabled scopes, hides denied sources, and reports actual failures',async t=>{
  t.mock.method(globalThis,'fetch',async(path:string)=>new Response('{}',{status:path.includes('research')?403:path.includes('sales')?404:503}));
  const result=await searchRecords('a',['research','sales','procurement'],false,'reader',new AbortController().signal);
  assert.deepEqual(result.rows,[]);assert.equal(result.error,'采购读取失败，请重新搜索。');
  const empty=await searchRecords('a',[],false,'reader',new AbortController().signal);
  assert.deepEqual(empty,{rows:[],error:''});
});

test('aborted searches do not report errors as failed reads',async t=>{
  const controller=new AbortController();
  t.mock.method(globalThis,'fetch',async()=>{controller.abort();throw new DOMException('Cancelled','AbortError');});
  assert.deepEqual(await searchRecords('a',['procurement'],true,'reader',controller.signal),{rows:[],error:''});
});
