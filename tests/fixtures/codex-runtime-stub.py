"""Deterministic stdio failure injection, never a sandbox/model verification."""
import json
import os
import sys
import threading
import time
import tomllib
import urllib.request

lock = threading.Lock()
cancelled = threading.Event()
context_file = os.path.join(os.environ['CODEX_HOME'], 'stub-context.json')
history = []
goal = None
answer_ready=threading.Event()
business_ready=threading.Event()
late_interrupt = None


def emit(value):
    with lock:
        print(json.dumps(value), flush=True)


def turn(thread, prompt):
    prompt = prompt.rsplit('\nCurrent message:\n',1)[-1]
    prompt = prompt.split('\n\nSelected file references:',1)[0].split('\n\nSelected reference data',1)[0]
    prompt = prompt.split('\n\n（系统附注，非用户所写：',1)[0]  # 控制器在每轮用户消息后附上当前北京时间
    if prompt == 'CHAT_TRUNCATION' or prompt.startswith(('Continue the same answer', 'The answer above uses formulas')):
        turn_id = 'turn-1' if prompt == 'CHAT_TRUNCATION' else 'turn-resumed'
        config = tomllib.loads(open(os.path.join(os.environ['CODEX_HOME'], 'config.toml')).read())
        request = urllib.request.Request(config['model_providers']['deepseek']['base_url'] + '/responses',
            data=json.dumps({'model':'deepseek-flash','input':history}).encode(),
            headers={'Authorization':'Bearer '+os.environ['HONGHAO_MODEL_TOKEN']})
        status = 'failed'
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request,timeout=15) as response:
            for line in response:
                if not line.startswith(b'data:'): continue
                event = json.loads(line[5:])
                if event['type'] == 'response.output_text.delta':
                    emit({'method':'item/agentMessage/delta','params':{'threadId':thread,'turnId':turn_id,'itemId':turn_id,'delta':event['delta']}})
                elif event['type'] == 'response.completed':
                    status = 'completed'
        if prompt == 'CHAT_TRUNCATION':
            assert cancelled.wait(3)
        emit({'method':'turn/completed','params':{'threadId':thread,'turn':{'id':turn_id,'status':status}}})
        return
    if prompt.startswith('H07_REMEMBER '):
        emit({'id':997,'method':'item/tool/call','params':{'threadId':thread,'turnId':'turn-1','callId':'memory-1','tool':'remember','arguments':json.loads(prompt[13:])}})
        assert business_ready.wait(10)
    if prompt.startswith('H07_WECOM '):
        emit({'id':997,'method':'item/tool/call','params':{'threadId':thread,'turnId':'turn-1','callId':'wecom-1','tool':'wecom','arguments':json.loads(prompt[10:])}})
        assert business_ready.wait(10)
    if prompt.startswith('H07_PAST '):
        emit({'id':997,'method':'item/tool/call','params':{'threadId':thread,'turnId':'turn-1','callId':'past-1','tool':'past_chats','arguments':json.loads(prompt[9:])}})
        assert business_ready.wait(10)
    if prompt.startswith('H07_BRAIN '):
        emit({'id':997,'method':'item/tool/call','params':{'threadId':thread,'turnId':'turn-1','callId':'brain-1','tool':'second_brain','arguments':json.loads(prompt[10:])}})
        assert business_ready.wait(10)
    if prompt.startswith('H07_LOOKUP'):
        command='cat '+os.path.join(os.environ['CODEX_HOME'],'memories_v2','MEMORY.md')
        emit({'method':'item/started','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'commandExecution','id':'look','command':command}}})
        emit({'method':'item/completed','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'commandExecution','id':'look','command':command,'aggregatedOutput':'','exitCode':0}}})
    if prompt.startswith('H08_BUSINESS'):
        emit({'id':997,'method':'item/tool/call','params':{'threadId':thread,'turnId':'turn-1','callId':'business-1','tool':'business_query','arguments':{'scope':'airesults','resource':'overview'}}})
        assert business_ready.wait(10)
    if prompt == 'H06_STEPS':
        for source, state in [('foreign-thread','pending'), (thread,'inProgress'), (thread,'inProgress'), (thread,'completed')]:
            emit({'method':'turn/plan/updated','params':{'threadId':source,'turnId':'turn-1','plan':[{'step':'核对台账','status':state}]}})
    if prompt.startswith('H06_PLAN'):
        emit({'method':'item/started','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'agentMessage','id':'progress-1','phase':'commentary'}}})
        for delta in ('我先确认报告格式，','再整理计划。'):
            emit({'method':'item/agentMessage/delta','params':{'threadId':thread,'turnId':'turn-1','itemId':'progress-1','delta':delta}})
        emit({'method':'item/completed','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'agentMessage','id':'progress-1','phase':'commentary','text':'我先确认报告格式，再整理计划。'}}})
    if prompt.startswith('H06_PLAN'):
        emit({'method':'item/started','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'agentMessage','id':'late-phase','phase':'final_answer'}}})
        emit({'method':'item/agentMessage/delta','params':{'threadId':thread,'turnId':'turn-1','itemId':'late-phase','delta':'先计算，再确认。'}})
        emit({'method':'item/completed','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'agentMessage','id':'late-phase','phase':'commentary','text':'先计算，再确认。'}}})
        emit({'method':'item/completed','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'commandExecution','id':'calc','command':'python3 -c "print(71*29)"','aggregatedOutput':'2059','exitCode':0}}})
    if prompt.startswith('H06_PLAN'):
        emit({'method':'item/agentMessage/delta','params':{'threadId':thread,'turnId':'turn-1','itemId':'legacy-progress','delta':'需要先了解你的偏好。'}})
    if prompt.startswith(('H06_PLAN','H06_ASK')):
        emit({'id':998,'method':'item/tool/requestUserInput','params':{'threadId':thread,'turnId':'turn-1','itemId':'q1','questions':[{'id':'format','header':'格式','question':'使用哪种格式？','options':[{'label':'表格','description':'便于核对'},{'label':'文字','description':'简要说明'}]}]+([{'id':'detail','header':'内容深度','question':'需要多详细？','options':[{'label':'简要结论','description':'只展示结果'},{'label':'详细步骤','description':'逐项核对'}]}] if prompt.startswith(('H06_PLAN_TWO','H06_ASK')) else [])}})
        while not answer_ready.wait(.05):
            if cancelled.is_set():break
    if prompt=='DSML':
        emit({'method':'item/agentMessage/delta','params':{'threadId':thread,'turnId':'turn-1','delta':'<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="exec">'}})
        return
    if 'H05' in prompt:
        usage={'last':{'totalTokens':2400},'total':{'totalTokens':18000},'modelContextWindow':996147}
        emit({'method':'thread/tokenUsage/updated','params':{'threadId':'foreign-thread','turnId':'turn-1','tokenUsage':{**usage,'last':{'totalTokens':9999}}}})
        emit({'method':'thread/tokenUsage/updated','params':{'threadId':thread,'turnId':'turn-1','tokenUsage':usage}})
        for method in ('item/started','item/completed'):
            emit({'method':method,'params':{'threadId':thread,'turnId':'turn-1','item':{'type':'contextCompaction','id':'compact-1'}}})
            if method=='item/started' and prompt=='H05 first work':
                release=os.environ.get('H05_COMPACTION_RELEASE')
                if release:
                    deadline=time.monotonic()+30
                    while not os.path.isfile(release):
                        if cancelled.wait(.02): return
                        if time.monotonic()>deadline: raise RuntimeError('Synthetic compaction release timed out')
                else: cancelled.wait(1.5)
        emit({'method':'item/started','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'reasoning','id':'reasoning-1'}}})
        if prompt!='H05 summary-only':emit({'method':'item/reasoning/summaryTextDelta','params':{'threadId':thread,'turnId':'turn-1','itemId':'reasoning-1','summaryIndex':0,'delta':'核对合成输入，准备回复。'}})
        # 有摘要的思考不再显示原文；只在结束时才给出摘要的情况不发原文增量
        if prompt!='H05 summary-only':emit({'method':'item/reasoning/textDelta','params':{'threadId':thread,'turnId':'turn-1','itemId':'reasoning-1','delta':'PRIVATE_SYNTHETIC_REASONING_NOT_FOR_UI'}})
        emit({'method':'item/reasoning/summaryTextDelta','params':{'threadId':'foreign-thread','turnId':'turn-1','itemId':'reasoning-1','summaryIndex':0,'delta':'FOREIGN_SYNTHETIC_SUMMARY'}})
        if prompt=='H05 summary-only':emit({'method':'item/completed','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'reasoning','id':'reasoning-1','summary':['核对合成输入，准备回复。'],'content':['PRIVATE_SYNTHETIC_REASONING_NOT_FOR_UI']}}})
        emit({'method':'item/started','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'agentMessage','id':'h05-progress','phase':'commentary'}}})
        emit({'method':'item/agentMessage/delta','params':{'threadId':thread,'turnId':'turn-1','itemId':'h05-progress','delta':'正在核对合成输入。'}})
        emit({'method':'item/completed','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'agentMessage','id':'h05-progress','phase':'commentary','text':'正在核对合成输入。'}}})
        if prompt=='H05 chat question':cancelled.wait(1.5)
    if prompt.startswith(('H08_NATIVE_SILENCE', 'H08_NATIVE_COMMAND_WAIT')):
        command = 'COMMAND_WAIT' in prompt
        params = {'threadId':thread,'turnId':'turn-1','item':{'type':'commandExecution','id':'slow-command'}}
        if command:
            emit({'method':'item/started','params':params})
        cancelled.wait(2)
        if command:
            emit({'method':'item/completed','params':params})
    if prompt.startswith('H06_GENERATE'):
        from pathlib import Path
        from zipfile import ZipFile
        from openpyxl import Workbook
        assert Path('inputs').is_dir() and Path('work').is_dir()
        with ZipFile('outputs/核对结果.docx','w') as doc:
            doc.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
            doc.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
            doc.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>合成核对结果：7件，合计14元</w:t></w:r></w:p></w:body></w:document>')
        book=Workbook();book.active.append(['数量','金额']);book.active.append([7,14]);book.save('outputs/核对结果.xlsx');book.close()
        emit({'method':'item/completed','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'commandExecution','id':'h06-file-tool'}}})
    if prompt.startswith('H06_BAD_FILE'):
        from pathlib import Path
        Path('outputs/invalid.xlsx').write_bytes(b'not an Excel workbook')
    model_done = None
    if 'PROXY_DELAY' in prompt:
        model_done = threading.Event()
        def model():
            try:
                config = tomllib.loads(open(os.path.join(os.environ['CODEX_HOME'], 'config.toml')).read())
                request = urllib.request.Request(config['model_providers']['deepseek']['base_url'] + '/responses',
                    data=json.dumps({'model': 'deepseek-flash', 'input': history}).encode(),
                    headers={'Authorization': 'Bearer ' + os.environ['HONGHAO_MODEL_TOKEN']})
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                with opener.open(request, timeout=45) as response: response.read()
            except Exception as error:
                with open(os.path.join(os.environ['CODEX_HOME'], 'stub-model-error'), 'w') as report:
                    cause = getattr(error, 'reason', error)
                    report.write(json.dumps({'type': type(error).__name__, 'cause': type(cause).__name__, 'errno': getattr(cause, 'errno', None)}))
            finally:
                model_done.set()
        threading.Thread(target=model, daemon=True).start()
    for delta in ('synthetic ', 'runtime ', 'reply'):
        if cancelled.wait(0.12 if 'LONG' not in prompt else 0.5):
            break
        emit({'method': 'item/agentMessage/delta', 'params': {'threadId': thread, 'turnId': 'turn-1', 'itemId': 'item-1', 'delta': delta}})
        if 'EOF' in prompt:
            os._exit(0)
        if 'MALFORMED' in prompt:
            print('{broken', flush=True)
            os._exit(0)
        if 'TOOL' in prompt:
            emit({'id': 999, 'method': 'item/commandExecution/requestApproval', 'params': {'threadId': thread}})
            return
        if 'OUTPUT_BUDGET' in prompt:
            emit({'method': 'item/agentMessage/delta', 'params': {'threadId': thread, 'turnId': 'turn-1', 'delta': 'x' * 65537}})
            return
    if 'MARKDOWN' in prompt:
        markdown='\n\n## 合成排班表\n\n**合成说明**：按人员和日期核对。\n\n| 人员 | 周一 | 周二 | 周三 | 周四 | 周五 | 周六 | 周日 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| 合成员工甲 | 早班 | 中班 | 晚班 | 早班 | 中班 | 晚班 | 休息 |\n\n- 第一项\n- 第二项\n\n> 仅用于测试\n\n```python\nprint("synthetic")\n```\n\n[安全链接](https://example.com) [不安全链接](javascript:alert(1))\n\n![合成图片](https://invalid.example/synthetic.png)\n\n<script>window.syntheticMarkdownExecuted=true</script>\n'
        emit({'method':'item/agentMessage/delta','params':{'threadId':thread,'turnId':'turn-1','itemId':'item-1','delta':markdown}})
    if prompt.startswith('H06_GENERATE'):
        from urllib.parse import quote
        links=f"\n\n[下载核对结果]({quote(os.getcwd().replace(os.sep,'/').split(':')[-1])}/outputs/{quote('核对结果.xlsx')})，[未生成的附件](outputs/missing.md)"
        emit({'method':'item/agentMessage/delta','params':{'threadId':thread,'turnId':'turn-1','itemId':'item-1','delta':links}})
    if prompt == 'H05 wait for task stop':
        cancelled.wait()
    elif 'LONG' in prompt:
        cancelled.wait(10)
    if model_done is not None:
        while not cancelled.is_set() and not model_done.wait(.02):
            pass
    if not cancelled.is_set():
        history.append({'role':'assistant','content':'synthetic runtime reply'})
        with open(context_file,'w') as stored: json.dump(history,stored)
    if prompt.startswith('H06_PLAN') and not cancelled.is_set():emit({'method':'item/completed','params':{'threadId':thread,'turnId':'turn-1','item':{'type':'plan','id':'plan-1','text':'合成计划：先核对数据，再生成成果。'}}})
    if goal and not cancelled.is_set():goal['status']='budgetLimited' if 'H06_GOAL_BUDGET' in prompt else 'complete'
    emit({'method': 'turn/completed', 'params': {'threadId': thread, 'turn': {'id': 'turn-1', 'status': 'interrupted' if cancelled.is_set() else 'completed'}}})


for line in sys.stdin:
    request = json.loads(line)
    if 'id' not in request:
        continue
    if request.get('id')==997 and 'result' in request:
        assert request['result']['success']
        business_ready.set()
        continue
    if request.get('id')==998 and 'result' in request:
        assert isinstance(request['result']['answers']['format']['answers'],list)
        answer_ready.set();continue
    method, params = request['method'], request.get('params', {})
    if method == 'initialize':
        assert params['capabilities']['experimentalApi'] is True
        assert not any(name in os.environ for name in ('DEEPSEEK_API_KEY', 'HONGHAO_DATABASE_URL', 'H01_DEEPSEEK_API_KEY'))
        result = {}
    elif method == 'skills/list':
        from pathlib import Path
        skills=[{'path':str(path),'name':'demo','enabled':True} for path in Path.cwd().glob('.agents/skills/*/SKILL.md')]
        result = {'data': [{'skills':skills,'errors':[]}]}
    elif method in ('thread/start', 'thread/resume'):
        if method=='thread/resume' and os.path.exists(context_file):
            with open(context_file) as stored: history=json.load(stored)
        else: history=[]
        result = {'thread': {'id': params.get('threadId', 'synthetic-thread')}}
    elif method in ('thread/revert', 'thread/fork'):
        # 记下调用，供测试核对；名为 missing 的轮次模拟原生会话里已经没有这一轮
        with open(os.path.join(os.environ['CODEX_HOME'], 'stub-native-calls.jsonl'), 'a') as calls: calls.write(json.dumps({'method':method,**params})+'\n')
        if 'missing' in (params.get('beforeTurnId'), params.get('lastTurnId')):
            emit({'id':request['id'],'error':{'code':-32600,'message':'turn not found'}})
            continue
        if method=='thread/fork' and os.path.exists(context_file):
            with open(context_file) as stored: history=json.load(stored)
        result = {'thread': {'id': 'synthetic-fork' if method=='thread/fork' else params['threadId']}}
    elif method=='thread/goal/set':
        goal={**(goal or {}),**{k:v for k,v in params.items() if k in ('objective','status')}}
        result={'goal':goal}
    elif method=='thread/goal/get':result={'goal':goal}
    elif method == 'turn/start':
        if 'H07_SKILL' in params['input'][0]['text']:
            assert len(params['input'])==2 and params['input'][1]['type']=='skill'
            assert Path(params['input'][1]['path']).is_file()
        if 'H06_PLAN' in params['input'][0]['text']:
            assert params['collaborationMode']['mode']=='plan'
            assert params['collaborationMode']['settings']['developer_instructions'] is None
        assert params['effort'] == 'high'
        if params['input'][0]['text'].rsplit('\nCurrent message:\n',1)[-1].split('\n\nSelected file references:',1)[0].split('\n\n（系统附注，非用户所写：',1)[0]=='RPC_ERROR':
            emit({'id':request['id'],'error':{'code':-32000,'message':'PRIVATE_NATIVE_ERROR_NOT_FOR_LOG_OR_UI'}})
            continue
        history.append({'role':'user','content':params['input'][0]['text']})
        result = {'turn': {'id': 'turn-resumed' if params['input'][0]['text'].startswith(('Continue the same answer', 'The answer above uses formulas')) else 'turn-1'}}
    elif method == 'turn/steer':
        if params['expectedTurnId'] != 'turn-1' or params['input'][0]['text']=='STUB_REJECT':
            emit({'id':request['id'],'error':{'code':-32602,'message':'turn mismatch'}})
            continue
        history.append({'role':'user','content':params['input'][0]['text']})
        result={'turnId':'turn-1'}
    elif method == 'turn/interrupt':
        cancelled.set()
        if params['turnId'] == 'turn-1' and history and 'CHAT_TRUNCATION' in history[-1]['content']:
            late_interrupt = request['id']
            continue  # The native turn ends before its interrupt acknowledgement.
        result = {}
    else:
        result = {}
    emit({'id': request['id'], 'result': result})
    if method == 'turn/start':
        if late_interrupt is not None:
            emit({'id':late_interrupt,'error':{'code':-32602,'message':'Turn has already ended'}})
            late_interrupt = None
        emit({'method':'thread/status/changed','params':{'threadId':params['threadId'],'status':{'type':'active','activeFlags':[]}}})
        threading.Thread(target=turn, args=(params['threadId'], params['input'][0]['text']), daemon=True).start()
