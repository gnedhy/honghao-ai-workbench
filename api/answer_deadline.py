"""Leave time to answer: when a chat reply is still thinking near its limit, answer from what it already has."""
import json
import time

RESERVE = 45  # 秒；留给写回答的时间
NOTICE = ('本轮时间快到了。现在直接用上面已经取得的资料回答，不再查询。先给结论，数字只用已有结果里的；'
          '还没查到或没核对的部分，用一句话说明。资料不足以回答时，直接说明缺什么。')
WRITING = ('response.output_text.', 'response.function_call_arguments.')
ENDED = ('response.completed', 'response.incomplete', 'response.failed')


def _answering(line):
    if not line.startswith(b'data:') or line[5:].strip() == b'[DONE]':
        return False
    event = json.loads(line[5:])
    kind = event.get('type') or ''
    return kind in ENDED or kind.startswith(WRITING) or (event.get('item') or {}).get('type') in ('message', 'function_call')


def stream(send, body, deadline, restart, hurry, patience=None, ready=''):
    """send(请求) 逐行给出数据流。hurry() 通知用户；restart() 放弃正在进行的请求。

    patience：数据已经取全时，最多再想这么多秒；到时不再思考，带着 ready 的提示直接写，仍可继续查询。"""
    latest = deadline - RESERVE
    if time.monotonic() < latest:
        soon = latest if patience is None else min(latest, time.monotonic() + patience)
        answering = False
        for line in send(body):
            answering = answering or _answering(line)
            if not answering and time.monotonic() >= soon:
                break
            yield line
        else:
            return
        restart()
        if time.monotonic() < latest:
            yield from send({**body, 'reasoning': {'effort': 'none'}, 'input': [*body['input'], {'role': 'developer', 'content': ready}]})
            return
    hurry()
    yield from send({**body, 'tools': [], 'tool_choice': 'none', 'reasoning': {'effort': 'none'},
                     'input': [*body['input'], {'role': 'developer', 'content': NOTICE}]})
