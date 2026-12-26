"""用真实 Harness 验证：DeepSeek 的原始思维链能到达处理记录；工作模式用 Code Mode 和官方系统提示词；聊天里模型自己决定是否联网。"""
import io
import json
from unittest.mock import Mock

from api import codex_runtime as runtime
from api.identity import IdentityStore
from tests.test_ai_runtime import controlled, ended, endpoint  # noqa: F401
from tests.test_ai_workspace import login, submit
from tests.test_native_collaboration import native_agent_binary, native_app_server  # noqa: F401


def _provider(sent, outputs):
    """按顺序回放 outputs；每个元素是一次响应里的输出 item 列表。"""
    def provider(*args, **kwargs):
        connection = Mock(sock=None)
        connection.request.side_effect = lambda *values: sent.append(json.loads(values[2]))
        def response():
            n = len(sent)
            items = outputs[min(n, len(outputs)) - 1]
            events = [{'type':'response.created','response':{'id':f'resp{n}','status':'in_progress'}}]
            for index, item in enumerate(items):
                if item['type'] == 'reasoning':
                    text = item['content'][0]['text']
                    events += [{'type':'response.output_item.added','output_index':index,'item':{**item,'content':[]}},
                               {'type':'response.reasoning_text.delta','output_index':index,'item_id':item['id'],'content_index':0,'delta':text},
                               {'type':'response.reasoning_text.done','output_index':index,'item_id':item['id'],'content_index':0,'text':text}]
                elif item['type'] == 'message':
                    events += [{'type':'response.output_item.added','output_index':index,'item':{**item,'content':[]}},
                               {'type':'response.output_text.delta','output_index':index,'item_id':item['id'],'content_index':0,'delta':item['content'][0]['text']}]
                else:
                    events.append({'type':'response.output_item.added','output_index':index,'item':item})
                events.append({'type':'response.output_item.done','output_index':index,'item':item})
            events.append({'type':'response.completed','response':{'id':f'resp{n}','status':'completed','output':items,
                           'usage':{'input_tokens':40,'output_tokens':20,'total_tokens':60}}})
            stream = io.BytesIO(''.join('data: '+json.dumps(event)+'\n\n' for event in events).encode())
            stream.status = 200
            return stream
        connection.getresponse.side_effect = response
        return connection
    return provider


def test_raw_reasoning_reaches_the_thinking_record(native_app_server, monkeypatch):
    _, client, _, _ = native_app_server
    thought = '先确认统计口径，再给出结论。'
    answer = '本周共 34 次拜访。'
    sent = []
    outputs = [[{'id':'rs1','type':'reasoning','summary':[],'content':[{'type':'reasoning_text','text':thought}]},
                {'id':'msg1','type':'message','role':'assistant','content':[{'type':'output_text','text':answer}]}]]
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', _provider(sent, outputs))
    path = endpoint(submit(client, mode='chat', content='本周拜访了多少次？'))
    assert client.post(path, json={}).is_success
    run = ended(client, path)
    assert (run['status'], run['output']) == ('completed', answer)
    assert run['thinking_summary'] == thought
    # 当前北京时间随用户消息进入对话历史，不由代理另外插入
    assert [item['role'] for item in sent[0]['input']].count('developer') == 0
    assert '当前北京时间：' in sent[0]['input'][-1]['content']


def test_work_mode_runs_code_mode_with_official_instructions(native_app_server, monkeypatch):
    """工作模式按官方设置用 Code Mode：模型看到 exec、wait 和向用户提问的工具，命令、改文件等工具在脚本里调用；系统提示词来自官方目录。"""
    settings, client, users, _ = native_app_server
    # 技能包的长路径在 Windows 上超出限制，这里不带技能
    IdentityStore(settings.database_url).update_user(users[0]['id'], ai_enabled=True, scope_levels={'tasks':2, 'library':2})
    login(client, 'alice')
    answer = '已完成。'
    sent = []
    outputs = [[{'id':'ct1','type':'custom_tool_call','name':'exec','call_id':'call_1','input':'text("合成脚本结果 " + (6 * 7));'}],
               [{'id':'msg1','type':'message','role':'assistant','content':[{'type':'output_text','text':answer}]}]]
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', _provider(sent, outputs))
    path = endpoint(submit(client, content='说明一下当前目录的用途，不需要生成文件。'))
    assert client.post(path, json={}).is_success
    run = ended(client, path)
    assert (run['status'], run['output']) == ('completed', answer), run['stop_reason']
    tools = {tool['name']: tool for tool in sent[0]['tools']}
    assert {name: tool['type'] for name, tool in tools.items()} == {'exec':'custom', 'wait':'function', 'request_user_input':'function'}
    assert 'apply_patch' in tools['exec']['description'] and 'exec_command' in tools['exec']['description']
    # 脚本由 Harness 执行，结果回到下一次请求
    result = next(item for item in sent[1]['input'] if item.get('type') == 'custom_tool_call_output')
    assert '合成脚本结果 42' in json.dumps(result, ensure_ascii=False)
    # 官方目录里的系统提示词作为 instructions 送到模型，后面接产品身份；不在对话里重复
    official = json.loads(runtime.MODEL_CATALOG.read_text(encoding='utf-8'))['models'][0]['base_instructions']
    assert sent[0]['instructions'].startswith(official + '\n' + runtime.PRODUCT_IDENTITY)
    assert all(official not in str(item.get('content')) for item in sent[0]['input'])


def test_chat_model_decides_to_search_the_web(native_app_server, monkeypatch):
    """聊天里没有明说“联网”，模型自己调用搜索工具；结果回到模型后给出答复。"""
    _, client, _, config = native_app_server
    config['web_tools'] = True
    answer = '合成材料的熔点约为 120 度。'
    sent = []; searched = []
    def search(name, body, *args):
        searched.append((name, body['query']))
        return True, {'results':[{'title':'合成资料','url':'https://example.com/a','summary':'熔点约 120 度'}]}, True
    monkeypatch.setattr(runtime.web_tools, 'request', search)
    outputs = [[{'id':'fc1','type':'function_call','name':'web_search','call_id':'call_1','arguments':json.dumps({'query':'合成材料 熔点'},ensure_ascii=False)}],
               [{'id':'msg1','type':'message','role':'assistant','content':[{'type':'output_text','text':answer}]}]]
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', _provider(sent, outputs))
    path = endpoint(submit(client, mode='chat', content='合成材料的熔点是多少？'))
    assert client.post(path, json={}).is_success
    run = ended(client, path)
    assert (run['status'], run['output']) == ('completed', answer), run['stop_reason']
    assert searched == [('web_search', '合成材料 熔点')]
    assert [tool['name'] for tool in sent[0]['tools']] == ['web_search', 'web_fetch', 'remember', 'past_chats']
    assert runtime.CHAT_WEB_INSTRUCTIONS in sent[0]['instructions']
    assert any(item.get('type') == 'function_call_output' and '熔点约 120 度' in str(item.get('output')) for item in sent[1]['input'])
    # 两次请求的指令和工具清单一致，后一次的输入以前一次为开头：模型端缓存可以命中
    assert (sent[0]['instructions'], sent[0]['tools']) == (sent[1]['instructions'], sent[1]['tools'])
    assert sent[1]['input'][:len(sent[0]['input'])] == sent[0]['input']
