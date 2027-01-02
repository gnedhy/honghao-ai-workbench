"""测试和本机预览用的企业微信 CLI 替身：输入输出照 wecom-cli 1.3.6，数据全是编的。"""
import json
import os
import sys
import time
from datetime import date, timedelta
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')
conf = Path(os.environ['WECOM_CLI_CONFIG_DIR'])
args = sys.argv[1:]
LINK = 'https://work.weixin.qq.com/ai/qc/gen?scode=synthetic'
PNG = bytes.fromhex('89504e470d0a1a0a0000000d4948445200000001000000010800000000' '3a7e9b55' '0000000a49444154789c6360000000020001' '48afa471' '0000000049454e44ae426082')

if args[:2] == ['auth', 'init']:
    assert not [key for key in os.environ if key.startswith('HONGHAO')], 'service environment leaked'
    print('正在获取二维码...\n请打开二维码链接扫码: \n' + LINK, flush=True)
    image = os.environ.get('TEMP', '') + '/dev/qr.png'
    Path(args[args.index('--output-qrcode') + 1]).write_bytes(Path(image).read_bytes() if Path(image).is_file() else PNG)
    print('二维码已保存到: scan.png\n等待扫码中...', flush=True)
    for _ in range(100):
        time.sleep(.1)
        if (conf.parent / 'scanned').exists():
            conf.mkdir(parents=True, exist_ok=True)
            (conf / 'credentials.enc').write_text('synthetic')
            sys.exit(0)
    sys.exit(1)
if not (conf / 'credentials.enc').exists():
    print(json.dumps({'error': {'type': 'auth', 'code': 1, 'message': '未授权'}}, ensure_ascii=False))
    sys.exit(1)
if '--help' in args:
    print('参数：--json，字段 begin_time、end_time')
    sys.exit(0)
command, params = ' '.join(args[:args.index('--json')] if '--json' in args else args), json.loads(args[args.index('--json') + 1]) if '--json' in args else {}
with (conf.parent / 'calls.jsonl').open('a', encoding='utf-8') as log:
    log.write(json.dumps([command, params], ensure_ascii=False) + '\n')
if command == 'identity whoami':
    out = {'bot': {'name': '示例助手'}, 'user': {'userid': 'wo1', 'name': '周小禾'}}
elif command == 'calendar schedules list':
    day = params.get('begin_time', '2027-01-02')[:10]
    out = {'schedule_list': [{'schedule_id': 'sc1', 'subject': '展厅灯光碰头', 'begin_time': day + ' 09:30:00', 'end_time': day + ' 10:00:00', 'location': '二楼小会议室'}]}
elif command == 'meeting list':
    day = params.get('begin_time', '2027-01-02')[:10]
    later = (date.fromisoformat(day) + timedelta(2)).isoformat()
    week = day < params.get('end_time', day)[:10]
    out = {'created_meetings': [{'meeting_id': 'mt2', 'subject': '展厅灯光碰头', 'begin_time': later + ' 09:30:00', 'end_time': later + ' 10:00:00'},
                                {'meeting_id': 'mt3', 'subject': '包装打样讨论', 'begin_time': later + ' 16:00:00', 'end_time': later + ' 17:00:00'}] if week else [],
           'attended_meetings': [{'meeting_id': 'mt1', 'subject': '新品手册过稿', 'begin_time': day + ' 14:00:00', 'end_time': day + ' 15:00:00'}]}
elif command == 'meeting get':
    note = {'mt1': {'note_url': 'https://doc.weixin.qq.com/synthetic-1', 'has_note_permission': True}, 'mt2': {'note_url': 'https://doc.weixin.qq.com/synthetic-2', 'has_note_permission': True}}
    out = {'meetings': [{'meeting_id': item['meeting_id'], **note.get(item['meeting_id'], {})} for item in params['meeting_ids']]}
elif command == 'contact users search':
    people = [('u1', '林一航', '市场部'), ('u2', '周小禾', '设计部'), ('u3', '高远', '行政部'), ('u4', '陈明', '生产部'), ('u5', '陈明', '品质部')]
    out = {'users': [{'userid': key, 'name': name, 'departments': [team]} for key, name, team in people if any(word in name for word in params['keywords'])]}
elif command == 'calendar schedules free list':
    day, last, slots = date.fromisoformat(params['begin_time'][:10]), date.fromisoformat(params['end_time'][:10]), []
    while day <= last:
        for left, right, busy in (('08:00', '10:00', ['高远']), ('10:00', '11:30', []), ('11:30', '15:00', ['周小禾']), ('15:00', '18:00', [])):
            if f'{day} {left}:00' >= params['begin_time'] or f'{day} {right}:00' > params['begin_time']:
                slots.append({'begin_time': max(f'{day} {left}:00', params['begin_time']), 'end_time': f'{day} {right}:00', 'busy_users': [{'userid': 'x', 'name': name} for name in busy]})
        day += timedelta(1)
    out = {'slots': slots, 'total_count': len(params['userids'])}
elif command == 'meeting create':
    if params['subject'] == '会断开':
        sys.exit(0)
    out = {'meeting_id': 'made1', 'meeting_code': '000000000'} if params['subject'] != '不让约' else {'errcode': 48002, 'errmsg': '没有权限'}
elif command == 'todo finish':
    out = {'items': [{'success': True, 'todo_id': item['todo_id']} for item in params['items']]}
elif command == 'todo create':
    refused = any(item.get('title') == '不让建' for item in params['items'])
    out = {'items': [{'success': not refused, 'title': params['items'][0]['title'], **({'errmsg': '没有权限'} if refused else {'todo_id': 'td1'})}]}
elif command == 'doc search':
    out = {'docs': [{'doc_name': '周会纪要', 'docid': 'd1'}]}
else:
    print(json.dumps({'errcode': 48002, 'errmsg': '接口没有权限'}, ensure_ascii=False))
    sys.exit(0)
print(json.dumps(out, ensure_ascii=False))
