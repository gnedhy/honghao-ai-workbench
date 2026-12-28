"""LOG12 使用层信号：追问、纠错、重新生成与反馈（零 DDL，落 task_runs.native_sources.usage_signals）。"""
import re
from datetime import UTC, datetime

# 明确的否定/纠错措辞；刻意不用宽泛词（如单独一个“改”字），避免把正常范围调整误判为纠错。
CORRECTION_RE = re.compile(r'(不对|错了|有误|算错|答错|口径错|数据不对|重新算|重算一下|应该是|并不是|搞错了|别瞎算|不对吧)')


def classify_user_text(text):
    s = (text or '').strip()
    return {
        'is_correction': bool(CORRECTION_RE.search(s)),
        'char_len': len(s),
    }


def compute_usage_signals(db, row):
    """db 为 _finish 所在事务连接，row 为 task_runs RETURNING * 记录。只读取计数与白名单枚举，不保存正文。"""
    run_id = row['id']
    conv_id = row.get('conversation_id')
    input_id = row.get('input_message_id')
    signals = {
        'version': 1,
        'computed_at': datetime.now(UTC).isoformat(),
        'status': row.get('status'),
        'stop_reason': row.get('stop_reason'),
        'is_regenerate': False,
        'regenerate_index': 1,
        'is_followup': False,
        'prior_input_turns': 0,
        'is_correction': False,
        'user_char_len': 0,
        'feedback_up_on_run': 0,
        'feedback_down_on_run': 0,
        'prior_negative_feedback_in_conversation': False,
    }
    if input_id:
        cnt = db.execute('SELECT count(*) FROM task_runs WHERE input_message_id=%s', (input_id,)).fetchone()
        n_runs = int(cnt[0] if isinstance(cnt, (tuple, list)) else next(iter(cnt.values()))) if cnt else 1
        signals['regenerate_index'] = max(1, n_runs)
        signals['is_regenerate'] = n_runs > 1
        r = db.execute('SELECT content FROM conversation_messages WHERE id=%s', (input_id,)).fetchone()
        content = (r[0] if isinstance(r, (tuple, list)) else (r or {}).get('content', '')) if r else ''
        c = classify_user_text(content)
        signals['is_correction'] = c['is_correction']
        signals['user_char_len'] = c['char_len']
    if conv_id:
        r2 = db.execute(
            'SELECT count(DISTINCT id) FROM conversation_messages WHERE conversation_id=%s '
            "AND role='user' AND id <> COALESCE(%s::text, '')",
            (conv_id, input_id)).fetchone()
        prior_inputs = int(r2[0]) if r2 else 0
        signals['prior_input_turns'] = prior_inputs
        signals['is_followup'] = prior_inputs > 0 and not signals['is_regenerate']
        # 反馈：本 run 的 up/down 数，以及同会话更早助手回答是否出现过 down（使用层纠错压力指标）
        frows = db.execute(
            "SELECT f.vote, m.run_id FROM answer_feedback f "
            'JOIN conversation_messages m ON m.id=f.message_id '
            'WHERE m.conversation_id=%s', (conv_id,)).fetchall()
        for vote, m_run_id in frows:
            if str(m_run_id) == str(run_id):
                if vote == 'up':
                    signals['feedback_up_on_run'] += 1
                elif vote == 'down':
                    signals['feedback_down_on_run'] += 1
            elif vote == 'down':
                signals['prior_negative_feedback_in_conversation'] = True
    return signals
