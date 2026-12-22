import time
from decimal import Decimal
from types import SimpleNamespace
import pytest
from api import web_tools, codex_runtime
from api.ai_control import AIControlStore
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint, ended
from tests.test_ai_workspace import submit

@pytest.mark.parametrize('name,args',[('bad',{}),('web_search',{'query':' '}),('web_search',{'query':'x'*129}),('web_fetch',{'url':'http://127.0.0.1'}),('web_fetch',{'url':'https://user:pass@example.com'}),('web_fetch',{'url':'file:///etc/passwd'}),('web_fetch',{'url':'http://server.local/x'})])
def test_web_arguments_reject_private_or_invalid(name,args):
    with pytest.raises(ValueError):web_tools.validate(name,args)

def test_native_tool_registration_boundary():
    # 聊天模式由模型决定是否联网：给搜索和读网页，不给图片搜索；走专门搜索流程或关闭联网时不给
    assert codex_runtime._mode_tools({'web_tools':True})==('web_search','web_fetch')
    assert codex_runtime._mode_tools({'web_tools':True,'public_search':True})==()
    assert codex_runtime._mode_tools({'web_tools':False})==()
    assert 'web_search' in codex_runtime._mode_tools({'web_tools':True,'file_work':True,'execution_mode':'plan'})
    assert web_tools.validate('web_search',{'query':' documentation '})=={'query':'documentation','count':3,'need_content':False}
    assert web_tools.validate('web_fetch',{'url':'https://example.com/path'})=={'url':'https://example.com/path'}

def test_search_shared_budget_and_ledger(controlled,monkeypatch):
    settings,client,_,config=controlled
    value=submit(client);path=endpoint(value);assert client.post(path,json={}).status_code==200
    run=ended(client,path)
    with transaction(settings.database_url,write=True) as db:
        db.execute("UPDATE task_runs SET status='running',phase='generating',ended_at=NULL,model_requests=0 WHERE id=%s",(run['id'],))
        owner=db.execute('SELECT owner_id FROM task_runs WHERE id=%s',(run['id'],)).fetchone()[0]
    run['owner_id']=owner
    control=AIControlStore(settings.database_url,settings.data_dir)
    monkeypatch.setattr(control,'read_key',lambda **kw:'synthetic')
    calls=[]
    monkeypatch.setattr(web_tools,'request',lambda *args:(calls.append(args[0]) or (True,{'results':[{'url':'https://example.com'}]},True)))
    config={**config,'model':'deepseek-flash','requests':1}
    controller=SimpleNamespace(url=settings.database_url,control=control)
    assert web_tools.execute(controller,run,config,'web_search',{'query':'public test'},time.monotonic()+30)[0]
    assert not web_tools.execute(controller,run,config,'web_search',{'query':'late'},time.monotonic()-1)[0]
    assert calls==['web_search']
    with transaction(settings.database_url) as db:
        row=db.execute("SELECT status,cost_cny,input_tokens,output_tokens FROM ai_request_usage WHERE run_id=%s AND purpose='web_search'",(run['id'],)).fetchone()
        assert row==('completed',Decimal('0.005'),0,0)

    # Chat and work record each actual tool charge; neither stops at a request count.
    monkeypatch.setattr(web_tools,'request',lambda *args:(True,{'results':[]},False))
    assert web_tools.execute(controller,run,config,'web_search',{'query':'empty'},time.monotonic()+30)[0]
    assert web_tools.execute(controller,run,config,'web_image_search',{'query':'red panda'},time.monotonic()+30)[0]
    with transaction(settings.database_url) as db:
        assert db.execute("SELECT cost_cny FROM ai_request_usage WHERE run_id=%s AND purpose='web_image_search'",(run['id'],)).fetchone()[0]==0
    monkeypatch.setattr(web_tools,'request',lambda *args: (_ for _ in ()).throw(TimeoutError()))
    assert not web_tools.execute(controller,run,config,'web_fetch',{'url':'https://example.com'},time.monotonic()+30)[0]
    with transaction(settings.database_url,write=True) as db:
        assert db.execute("SELECT count(*) FROM ai_request_usage WHERE run_id=%s AND purpose='web_search' AND status='void' AND cost_cny=0",(run['id'],)).fetchone()[0]==1
        assert db.execute("SELECT cost_cny FROM ai_request_usage WHERE run_id=%s AND purpose='web_fetch' AND status='pending'",(run['id'],)).fetchone()[0]==Decimal('0.005')
        db.execute("UPDATE ai_control_settings SET value=jsonb_set(value,'{user_monthly_cny}','\"0\"') WHERE section='budget'")
    monkeypatch.setattr(web_tools,'request',lambda *args:(True,{'results':[{'url':'https://example.com'}]},True))
    assert web_tools.execute(controller,run,config,'web_search',{'query':'after monthly threshold'},time.monotonic()+30)[0]
    with transaction(settings.database_url) as db:
        assert db.execute("SELECT count(*),sum(cost_cny) FROM ai_request_usage WHERE run_id=%s AND purpose='web_search' AND status='completed'",(run['id'],)).fetchone()==(2,Decimal('0.01'))

def test_provider_contract_and_bounded_content(monkeypatch):
    import json
    payload=json.dumps({'title':'public','content':'x'*20001}).encode()
    class Response:
        status=200
        def __init__(self):self.data=payload
        def read1(self,size):chunk,self.data=self.data[:size],self.data[size:];return chunk
    class Connection:
        sock=None
        def __init__(self,*args,**kwargs):assert args[0]=='api.deepseek.com'
        def request(self,method,path,body,headers):
            assert method=='POST' and path=='/v1/tools/fetch'
            assert json.loads(body)=={'url':'https://example.com'}
        def getresponse(self):return Response()
        def close(self):pass
    monkeypatch.setattr(web_tools.http.client,'HTTPSConnection',Connection)
    ok,result,billable=web_tools.request('web_fetch',{'url':'https://example.com'},'synthetic',time.monotonic()+5)
    assert ok and billable and result['truncated'] and len(result['content'])==20000
    with pytest.raises(TimeoutError):web_tools.request('web_fetch',{'url':'https://example.com'},'synthetic',time.monotonic()-1)


def test_image_results_only_real_supported_provider_images():
    def page(url,mime='image/jpeg'):
        return {'title':'Cat','imageinfo':[{'thumburl':url,'mime':mime,'descriptionurl':'https://commons.wikimedia.org/wiki/File:Cat.jpg','extmetadata':{'Artist':{'value':'<a>Jane &amp; John</a>'}}}]}
    rows=web_tools.image_results({'query':{'pages':{'1':page('https://thumb.wikimedia.org/cat.jpg'),'2':page('https://evil.example/cat.jpg'),'3':page('https://upload.wikimedia.org/cat.svg','image/svg+xml')}}})
    assert len(rows)==1 and rows[0]['author']=='Jane & John'
    assert web_tools.validate('web_image_search',{'query':'red panda'})['query']=='red panda'
    assert web_tools.image_results({})==[]
