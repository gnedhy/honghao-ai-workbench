"""Real App/API/PostgreSQL file loop; native/tool output is explicitly synthetic."""
import json
import os
from pathlib import Path
import socket
import subprocess
from threading import Thread
from time import monotonic, sleep

import uvicorn
from api import codex_runtime,mcp_connections
from api.identity import IdentityStore
from tests.test_ai_runtime import controlled
from tests.helpers import TEST_ADMIN_PASSWORD

Rpc=codex_runtime._Rpc


def browser_loop(controlled,script):
    _,client,_,_=controlled
    with socket.socket() as listener:
        listener.bind(('127.0.0.1',0));listener.listen()
        server=uvicorn.Server(uvicorn.Config(client.app,log_level='error',lifespan='off'))
        thread=Thread(target=lambda:server.run(sockets=[listener]),daemon=True);thread.start()
        try:
            until=monotonic()+10
            while not server.started and monotonic()<until: sleep(.02)
            assert server.started
            output=Path(os.environ.get('H06_UI_OUTPUT','.scratch/h06-ui'));output.mkdir(parents=True,exist_ok=True)
            with (output/'stdout.log').open('w',encoding='utf-8') as stdout,(output/'stderr.log').open('w',encoding='utf-8') as stderr:
                result=subprocess.run(['node',script],timeout=150,stdout=stdout,stderr=stderr,
                    env={**os.environ,'H06_TEST_API':f'http://127.0.0.1:{listener.getsockname()[1]}','H06_TEST_PASSWORD':TEST_ADMIN_PASSWORD})
            assert result.returncode==0,(output/'stderr.log').read_text(encoding='utf-8')
            rows=json.loads((output/'stdout.log').read_text(encoding='utf-8'))
            assert rows and all(row['passed'] for row in rows)
        finally:
            server.should_exit=True;thread.join(timeout=10);assert not thread.is_alive()


def test_browser_workspace_files_actual_consumers(controlled):
    browser_loop(controlled,'scripts/check-workspace-files.mjs')


def test_browser_workspace_modes_actual_consumers(controlled,monkeypatch):
    # 员工只授权 CRM；检测结果是合成的，不连接真实服务。
    settings,_,users,_=controlled
    async def check(config,probe):
        names=[probe,'crm_query']
        return {'state':'connected','message':'合成检测正常','tools':names,'steps':[{'label':'建立连接','status':'通过','ms':1}],
                'tool_checks':[{'name':name,'status':'调用通过' if name==probe else '定义通过'} for name in names]}
    monkeypatch.setattr(mcp_connections,'check_service',check)
    monkeypatch.setattr(mcp_connections,'configured_servers',lambda:{'honghao-crm':{},'honghao-mes':{}})
    # 计划转执行会新开原生会话，历史里带着计划那句话；合成桩按整段文字认指令，这里只让它认当前这句。
    call=Rpc.call
    def current_only(self,method,params,*args,**kwargs):
        if method=='turn/start':
            history,marker,now=params['input'][0]['text'].partition('\nCurrent message:\n')
            if marker: params['input'][0]['text']=history.replace('H06_PLAN','合成历史')+marker+now
        return call(self,method,params,*args,**kwargs)
    monkeypatch.setattr(Rpc,'call',current_only)
    settings.module_modes.update(mcp='active')
    for user in users:
        IdentityStore(settings.database_url).update_user(user['id'],scope_levels={'tasks':2,'library':2,'plugins':2,'skills':2,'mcp':2,'crm':2})
    browser_loop(controlled,'scripts/check-workspace-modes.mjs')
