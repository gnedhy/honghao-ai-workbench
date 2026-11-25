"""Pure-text bridge between native collaboration tools and a flat function provider."""
import json
import re

NAMESPACE = 'collaboration'
NAMES = ('spawn_agent', 'wait_agent')


def model_tools(native_tools):
    group = next((item for item in native_tools
                  if item.get('type') == 'namespace' and item.get('name') == NAMESPACE), {})
    tools = []
    for item in group.get('tools', []):
        name = item.get('name')
        if item.get('type') != 'function' or name not in NAMES:
            continue
        spec = item['parameters']
        fields = ('task_name', 'message') if name == 'spawn_agent' else ('timeout_ms',)
        properties = {
            key: {k: v for k, v in definition.items() if k != 'encrypted'}
            for key, definition in spec['properties'].items() if key in fields
        }
        tools.append({**item, 'parameters': {
            **spec, 'properties': properties, 'additionalProperties': False,
            'required': [key for key in spec.get('required', []) if key in properties],
        }})
    return tools


def history_items(items, assignment):
    normalized = []
    outputs = set()
    last_result = None
    for item in items:
        if item.get('type') == 'function_call' and item.get('namespace') == NAMESPACE and item.get('name') in NAMES:
            outputs.add(item.get('call_id'))
            normalized.append({k:v for k,v in item.items() if k != 'namespace'})
        elif item.get('type') == 'function_call_output' and item.get('call_id') in outputs:
            last_result = dict(item)
            normalized.append(last_result)
        elif item.get('type') == 'agent_message':
            parts = item.get('content', [])
            text = ''.join(part.get('text', '') for part in parts if part.get('type') == 'input_text')
            if assignment and text.startswith('Message Type: NEW_TASK'):
                # 0.171 represents the provider's original spawn input as an opaque
                # content part. Only recover the assignment retained by this run.
                normalized.append({'role':'user','content':'Parent task delegated this text-only assignment:\n'+assignment})
            elif not assignment and last_result is not None:
                last_result['output'] = json.dumps({'result':last_result.get('output'),
                    'quoted_agent_message':text}, ensure_ascii=False)
        else:
            normalized.append(item)
    return normalized


def restore_calls(event, allowed, assignments):
    """Forward only validated, complete calls. A child receives no callable tools."""
    kind = event.get('type', '')
    # Each complete output_item includes the accumulated arguments. The native
    # parser executes that item; intermediate provider arguments are unnecessary.
    if kind.startswith('response.function_call_arguments.'):
        if not allowed: raise ValueError('child tools unavailable')
        return False
    if '_call' in kind or 'tool_call' in kind or 'namespace' in kind:
        raise ValueError('unavailable collaboration event')
    item = event.get('item', {})
    if kind == 'response.output_item.added' and item.get('type') == 'function_call':
        if item.get('name') not in allowed: raise ValueError('unavailable collaboration tool')
        return False
    for item in ([item] if item else []) + event.get('response', {}).get('output', []):
        if item.get('type') in ('message', 'reasoning', 'compaction'):
            continue
        if item.get('type') != 'function_call':
            raise ValueError('unavailable collaboration output')
        name = item.get('name')
        if name not in allowed or item.get('namespace') or not isinstance(item.get('arguments'), str):
            raise ValueError('unavailable collaboration tool')
        args = json.loads(item['arguments'])
        if not isinstance(args, dict):
            raise ValueError('invalid collaboration arguments')
        if name == 'spawn_agent':
            if set(args) != {'task_name','message'} or any(not isinstance(v,str) or not v.strip() for v in args.values()):
                raise ValueError('invalid delegation')
            if not re.fullmatch(r'[a-z][a-z0-9_]{0,47}',args['task_name']) or len(args['message'])>8000:
                raise ValueError('invalid delegation')
            if assignments.setdefault('/root/'+args['task_name'], args['message']) != args['message']:
                raise ValueError('conflicting delegation name')
            # Native children need only their delegated text.
            args['fork_turns'] = 'none'
            item['arguments'] = json.dumps(args, ensure_ascii=False)
        elif set(args) - {'timeout_ms'} or 'timeout_ms' in args and type(args['timeout_ms']) is not int:
            raise ValueError('invalid wait')
        item['namespace'] = NAMESPACE
    return True
