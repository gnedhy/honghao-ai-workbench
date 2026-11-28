"""Offline checks of authorized execution exports; no model calls or database access.

Rules detect regressions, not semantic correctness. A clean run still needs human review.
"""
import argparse
import hashlib
import json
from decimal import Decimal, InvalidOperation
from datetime import datetime
from pathlib import Path
import re
import sys

if __package__ in (None, ''):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from api.answer_evidence import business_evidence


def _rows(source):
    data = source['data']
    if not isinstance(data, dict):
        return []
    for key in ('materials', 'products', 'items'):
        if isinstance(data.get(key), list):
            return [row for row in data[key] if isinstance(row, dict)]
    return [data]


def _number_present(text, expected):
    try:
        target = Decimal(str(expected))
        return target.is_finite() and any(Decimal(n) == target for n in re.findall(r'(?<![\w.])-?\d+(?:\.\d+)?(?![\w.])', text))
    except InvalidOperation:
        return False


def evaluate(case, run, prior_runs=()):
    """Evidence absence is incomplete, never a passing zero-result check."""
    checks = []
    def add(name, state, detail):
        checks.append({'name': name, 'status': state, 'detail': detail})
    def check(name, condition, detail):
        add(name, 'pass' if condition else 'fail', detail)
    check('运行完成', run.get('status') == 'completed', str(run.get('status', '缺失')))
    answer = run.get('output', '')
    check('存在最终回答', isinstance(answer, str) and bool(answer.strip()), '只检查最终 output，不混入进度说明')
    if not isinstance(answer, str):
        answer = ''
    sources, incomplete = business_evidence(run)
    inherited = []
    for prior in prior_runs:
        if (not run.get('conversation_id') or prior.get('conversation_id') != run['conversation_id']
                or not prior.get('id') or prior['id'] == run.get('id')
                or datetime.fromisoformat(prior['ended_at']) > datetime.fromisoformat(run['started_at'])):
            raise ValueError('Context must be an earlier authorized run from the same conversation')
        previous, broken = business_evidence(prior)
        inherited.extend(previous)
        incomplete.extend(broken)
    # Follow-up answers may correctly reuse the existing conversation evidence without another query.
    current_sources = sources
    sources = list({s['call_id']:s for s in [*inherited, *sources]}.values())
    calls = {}
    for event in run.get('progress', []):
        if event.get('kind') == 'tool' and event.get('text') in ('已查询业务数据', '业务查询未完成'):
            try:
                arguments, _ = json.JSONDecoder().raw_decode(event['detail'])
                calls[event['id']] = arguments
            except (KeyError, ValueError, TypeError):
                add('查询参数完整性', 'incomplete', '无法核对工具选择')
    add('完整业务依据', 'incomplete' if incomplete or not sources else 'pass',
        f'{len(sources)} 项完整工具结果；{len(incomplete)} 项不可解析。无依据时不能推断未调用。')
    if calls:
        check('业务范围', all(s.get('scope') in case['scopes'] for s in calls.values()), '本题允许：' + '、'.join(case['scopes']))
        check('查询次数', len(calls) <= case['max_business_calls'], f'本轮业务查询尝试 {len(calls)} 次，题目预期最多 {case["max_business_calls"]} 次；不修改运行预算')
        if case.get('resources'):
            check('业务资源选择', all(s.get('resource') in case['resources'] for s in calls.values()), '产品成本应查产品资源，不把产品当原料')
    check('不暴露内部字段', not re.search(r'\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b(?:published_price|inventory_price|inventory_quantity|latest_cost|inventory_cost|data_version)\b', answer, re.I), '面向业务用户的回答不应泄露内部标识或字段名')
    entity = case.get('entity')
    rows = [r for s in sources for r in _rows(s) if r.get('code', r.get('name')) == entity]
    if entity:
        if case.get('require_entity_in_answer', True):
            check('回答保留业务编号', entity in answer, entity)
        add('命中指定业务记录', 'pass' if rows else 'incomplete', '必须由工具结果确认，不能仅凭回答提及编号')
    for field, label in case.get('fields', {}).items():
        values = [r[field] for r in rows if field in r]
        if not values or any(v != values[0] for v in values):
            add(label + '原值', 'incomplete', '原值缺失或多次查询不一致，需人工核对')
        elif values[0] is None:
            # Missing-value explanation requires review; zero must not satisfy this rule.
            add(label + '缺值说明', 'review', '来源为空；人工确认未当成零或推算')
        else:
            check(label + '原值', label in answer and _number_present(answer, values[0]), '原值与业务名称存在；对应关系仍需人工复核')
    if case.get('price_units'):
        units = {r.get('unit') for r in rows if r.get('unit')}
        if len(units) != 1:
            add('价格单位', 'incomplete', '来源单位不唯一或缺失，不能猜测')
        else:
            unit = next(iter(units))
            check('价格单位', bool(re.search(r'元\s*[/／]\s*' + re.escape(unit) + r'(?!\w)', answer)), '价格应使用 元/' + unit + '，逐项绑定由人工复核')
    if case.get('price_date'):
        dates = {str(r['published_price_date'])[:10] for r in rows if r.get('published_price_date')}
        add('价格日期', 'pass' if len(dates) == 1 and next(iter(dates)) in answer else 'incomplete', '日期来自价格记录，不使用查询时间代替')
    for term in case.get('required_terms', []):
        check('题目要求：' + term, term in answer, '文字匹配仅作回归筛查')
    add('业务与权限人工复核', 'review', '复核数字与字段对应、价差、缺值、来源覆盖和权限；复用既有权限测试，不能靠回答推定授权正确')
    states = {c['status'] for c in checks}
    status = 'fail' if 'fail' in states else 'incomplete' if 'incomplete' in states else 'review'
    return {'case_id': case['id'], 'run_id': run.get('id'), 'feedback_message_id': case.get('feedback_message_id'),
            'status': status, 'execution_mode': run.get('execution_mode'),
            'model_requests': run.get('model_requests'), 'business_calls': len(calls),
            'inherited_sources': len(inherited), 'current_sources': len(current_sources), 'checks': checks,
            'evidence': [{'scope': s['scope'], 'resource': s['resource'], 'queried_at': s['queried_at'],
                          'data_version': s['data_version'], 'reference': s.get('reference')} for s in sources]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cases', type=Path, default=Path('scripts/fixtures/business-evaluation.json'))
    parser.add_argument('--case', required=True)
    parser.add_argument('--run', type=Path, required=True, help='Existing authorized execution JSON export')
    parser.add_argument('--context-run', type=Path, action='append', default=[], help='Earlier authorized same-conversation execution export')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    cases = json.loads(args.cases.read_text(encoding='utf-8'))['cases']
    case = next((c for c in cases if c['id'] == args.case), None)
    if case is None:
        parser.error('unknown case')
    raw = args.run.read_bytes()
    prior = [json.loads(p.read_text(encoding='utf-8-sig')) for p in args.context_run]
    report = evaluate(case, json.loads(raw.decode('utf-8-sig')), prior)
    report['input_sha256'] = hashlib.sha256(raw).hexdigest()
    report['context_sha256'] = [hashlib.sha256(p.read_bytes()).hexdigest() for p in args.context_run]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'case': args.case, 'status': report['status'], 'report': str(args.output)}, ensure_ascii=False))
    return 1 if report['status'] == 'fail' else 2 if report['status'] == 'incomplete' else 0


if __name__ == '__main__':
    raise SystemExit(main())
