"""LOG09–LOG12 三层日志 L2 trace 传递、JSONL 脱敏/行数/原子写入与使用层信号测试。"""
import asyncio
import json
import os
import stat
import time
from types import SimpleNamespace

from psycopg.types.json import Jsonb

from api import business_tools, codex_runtime, mcp_business as mcp, usage_signals
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint, ended  # noqa: F401  (pytest fixtures)
from tests.test_business_tools import login, make_run  # noqa: F401
from tests.test_business_tools import business as business  # noqa: F401


def _tool(fields):
    return SimpleNamespace(name='crm_ask_metric', input_schema={'type': 'object', 'properties': fields})


def test_l2_trace_context_passes_meta_and_writes_jsonl(monkeypatch, tmp_path):
    l2_file = tmp_path / 'l2_trace.jsonl'
    monkeypatch.setenv('HONGHAO_MCP_TRACE_JSONL', str(l2_file))
    seen = []

    class SessionWithMeta:
        async def call_tool(self, name, args, meta=None):
            seen.append((name, meta))
            return SimpleNamespace(is_error=False, content=[], structured_content={
                'result': json.dumps({'data': [{'v': 1}, {'v': 2}], 'row_count': 2})})

    reader = mcp.Reader(SessionWithMeta(), {'ask_metric': _tool({'metric': {}, 'date_from': {}, 'date_to': {}, 'customer': {}})})
    args = {'metric': 'sales_net', 'date_from': '2026-11-01', 'date_to': '2026-11-30', 'customer': '秘密客户名XYZ'}
    with mcp.mcp_trace_context(trace_id='trace-1111', run_id='run-2222'):
        out1 = asyncio.run(reader.call('ask_metric', args))
        out2 = asyncio.run(reader.call('ask_metric', args))
    assert out1['row_count'] == 2 and out2['row_count'] == 2
    assert seen[0][1] == {'trace_id': 'trace-1111', 'run_id': 'run-2222', 'wb_call_seq': 1}
    assert seen[1][1] == {'trace_id': 'trace-1111', 'run_id': 'run-2222', 'wb_call_seq': 2}

    rows = [json.loads(x) for x in l2_file.read_text(encoding='utf-8').splitlines()]
    assert len(rows) == 2
    assert rows[0]['layer'] == 2 and rows[0]['trace_id'] == 'trace-1111' and rows[0]['run_id'] == 'run-2222'
    assert rows[0]['wb_call_seq'] == 1 and rows[1]['wb_call_seq'] == 2
    assert rows[0]['ok'] is True and rows[0]['row_count'] == 2 and rows[0]['duration_ms'] >= 0
    assert rows[0]['intent'] == 'metric_query' and rows[0]['metric'] == 'sales_net' and rows[0]['date_from'] == '2026-11-01'
    assert stat.S_IMODE(l2_file.stat().st_mode) & 0o007 == 0
    assert '秘密客户名XYZ' not in l2_file.read_text(encoding='utf-8')
    assert len(l2_file.read_text(encoding='utf-8').splitlines()) == 2


def test_l2_without_trace_calls_session_two_pos_args_and_legacy_wire(monkeypatch, tmp_path):
    l2_file = tmp_path / 'l2_legacy.jsonl'
    monkeypatch.setenv('HONGHAO_MCP_TRACE_JSONL', str(l2_file))

    class LegacyTwoArgSession:
        def __init__(self):
            self.metas = []

        async def call_tool(self, name, args):
            # 严格只收 2 个位置参数，模拟既有 fake Session 与未开启 trace 的生产客户端
            self.metas.append(args)
            return SimpleNamespace(is_error=False, content=[], structured_content={'result': json.dumps({'row_count': 1, 'data': [1]})})

    sess = LegacyTwoArgSession()
    reader = mcp.Reader(sess, {'ask_metric': _tool({'metric': {}})})
    out = asyncio.run(reader.call('ask_metric', {'metric': 'sales_net'}))
    assert out['row_count'] == 1 and len(sess.metas) == 1
    rec = json.loads(l2_file.read_text(encoding='utf-8').splitlines()[0])
    assert rec['trace_id'] is None and rec['row_count'] == 1


def test_l2_error_code_and_unwritable_path_never_block_business(monkeypatch, tmp_path):
    l2_file = tmp_path / 'l2_err.jsonl'
    monkeypatch.setenv('HONGHAO_MCP_TRACE_JSONL', str(l2_file))

    class ErrSession:
        async def call_tool(self, name, args, meta=None):
            raise mcp.McpReadError('INVALID_PARAMETER：基期天数不一致', code='INVALID_PARAMETER')

    reader = mcp.Reader(ErrSession(), {'ask_metric': _tool({'metric': {}})})
    try:
        with mcp.mcp_trace_context(trace_id='trace-err-1', run_id='run-err-1'):
            asyncio.run(reader.call('ask_metric', {'metric': 'sales_net'}))
        raise AssertionError('expected McpReadError')
    except mcp.McpReadError as err:
        assert err.code == 'INVALID_PARAMETER'
    rec = json.loads(l2_file.read_text(encoding='utf-8').splitlines()[0])
    assert rec['ok'] is False and rec['error_code'] == 'INVALID_PARAMETER' and rec['row_count'] is None
    assert rec['trace_id'] == 'trace-err-1'

    # 日志目录不可写/不存在时，业务读取照常成功返回
    monkeypatch.setenv('HONGHAO_MCP_TRACE_JSONL', '/nonexistent_dir_st15_19/nested/l2.jsonl')

    class OkSession:
        async def call_tool(self, name, args, meta=None):
            return SimpleNamespace(is_error=False, content=[], structured_content={'result': json.dumps({'row_count': 0, 'data': []})})

    out = asyncio.run(mcp.Reader(OkSession(), {'ask_metric': _tool({})}).call('ask_metric', {}))
    assert out['row_count'] == 0


def test_log12_usage_signals_and_finish_persistence(business):
    settings, client, _, user = business
    login(client)
    run1 = make_run(settings, client, user['id'])
    with transaction(settings.database_url, write=True) as db:
        db.execute("UPDATE task_runs SET output='正常回答正文' WHERE id=%s", (run1['id'],))
        db.execute("INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,task_id,run_id) "
                   "VALUES(%s,%s,%s,'assistant','work','正常回答正文',now(),%s,%s)",
                   ('msg-assist-1', run1['conversation_id'], user['id'], run1['task_id'], run1['id']))
        codex_runtime._finish(db, run1['id'], 'completed')
    with transaction(settings.database_url) as db:
        ns = db.execute('SELECT native_sources FROM task_runs WHERE id=%s', (run1['id'],)).fetchone()[0]
        us1 = ns.get('usage_signals')
        assert us1 is not None and us1['is_followup'] is False and us1['is_regenerate'] is False and us1['is_correction'] is False

    with transaction(settings.database_url, write=True) as db:
        # 同会话第二条用户消息带纠错词，并收到 down 反馈
        input2 = 'input-msg-2'
        db.execute("INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,task_id) "
                   "VALUES(%s,%s,%s,'user','work','这个数据不对，应该是10万',now(),%s)",
                   (input2, run1['conversation_id'], user['id'], run1['task_id']))
        fake_row = {'id': 'fake-run-2', 'conversation_id': run1['conversation_id'], 'input_message_id': input2,
                    'status': 'running', 'stop_reason': None}
        us2 = usage_signals.compute_usage_signals(db, fake_row)
        assert us2['is_followup'] is True and us2['is_correction'] is True and us2['prior_input_turns'] >= 1

        db.execute('INSERT INTO answer_feedback(message_id,owner_id,vote,reason,note,updated_at) '
                   "VALUES('msg-assist-1',%s,'down','内容不准确','',now()) ON CONFLICT(message_id) "
                   "DO UPDATE SET vote=excluded.vote, reason=excluded.reason", (user['id'],))
        us3 = usage_signals.compute_usage_signals(db, fake_row)
        assert us3['prior_negative_feedback_in_conversation'] is True

    # 重生成：再插一条同一 input_message_id 的 task_runs 记录
    with transaction(settings.database_url, write=True) as db:
        dup_id = 'dup-run-for-same-input'
        db.execute("INSERT INTO task_runs(id,task_id,owner_id,input_message_id,conversation_id,status,phase,started_at,ended_at,runtime_version) "
                   "SELECT %s,task_id,owner_id,input_message_id,conversation_id,'completed','ended',now(),now(),'synthetic' FROM task_runs WHERE id=%s",
                   (dup_id, run1['id']))
        us4 = usage_signals.compute_usage_signals(db, {'id': dup_id, 'conversation_id': run1['conversation_id'],
                                                      'input_message_id': run1['input_message_id'],
                                                      'status': 'completed', 'stop_reason': None})
        assert us4['is_regenerate'] is True and us4['regenerate_index'] == 2


def test_business_tools_execute_emits_l2_under_usage_trace_id(business, monkeypatch, tmp_path):
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    from api.identity import IdentityStore
    IdentityStore(settings.database_url).update_user(user['id'], scope_levels={'plugins': 2, 'mcp': 2, 'tasks': 2, 'library': 2, 'crm': 2})
    login(client)
    monkeypatch.setattr(mcp, 'enabled', lambda _: True)
    l2_file = tmp_path / 'exec_l2.jsonl'
    monkeypatch.setenv('HONGHAO_MCP_TRACE_JSONL', str(l2_file))

    # 不 monkeypatch mcp.read，改 monkeypatch Reader.call 所依赖的真实底层连接，以真实穿过 mcp.read 外层与 ContextVar
    from contextlib import asynccontextmanager

    class FakeSession:
        async def initialize(self):
            return SimpleNamespace(instructions='')

        async def call_tool(self, name, args, meta=None):
            # meta 在真实 Reader.call 内按 trace 传入；此处记录闭包 external_seen
            FakeSession.seen_meta.append(meta)
            return SimpleNamespace(is_error=False, content=[], structured_content={'result': json.dumps({
                'data': [], 'row_count': 0, 'source': 'x', 'snapshot_id': 's1'})})

    FakeSession.seen_meta = []

    @asynccontextmanager
    async def fake_conn(_):
        yield FakeSession()

    async def fake_tools(session):
        yield SimpleNamespace(name='crm_query_view', description='v', input_schema={
            'type': 'object', 'properties': {'view': {}, 'date_from': {}, 'date_to': {}}, 'required': ['view']})

    monkeypatch.setattr(mcp.mcp_connections, 'service_session', fake_conn)
    monkeypatch.setattr(mcp.mcp_connections, 'configured_servers', lambda: {'honghao-crm': {'configured': True}})
    monkeypatch.setattr(mcp.mcp_connections, 'list_tools', fake_tools)

    from api.codex_runtime import CodexRuntime
    run = make_run(settings, client, user['id'])
    ok, body = business_tools.execute(
        CodexRuntime(settings), run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
        {'scope': 'crm', 'resource': 'query_view', 'arguments': {'view': 'v_person_performance'}}, time.monotonic() + 30)
    assert ok, body
    rows = [json.loads(x) for x in l2_file.read_text(encoding='utf-8').splitlines()]
    assert rows and all(r['trace_id'] == r['trace_id'] and r['trace_id'] for r in rows)
    trace_ids = {r['trace_id'] for r in rows}
    assert len(trace_ids) == 1
    tid = next(iter(trace_ids))
    with transaction(settings.database_url) as db:
        found = db.execute('SELECT id FROM ai_request_usage WHERE id=%s AND purpose=%s', (tid, 'business_query')).fetchone()
        assert found is not None and found[0] == tid
    assert all(m and m.get('trace_id') == tid for m in FakeSession.seen_meta)
