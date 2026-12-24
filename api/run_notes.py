"""Tell the user what a business query is doing in plain words. Written by code, so it costs no model time."""
from __future__ import annotations

import json
import re

CATALOGS = ('tools', 'list_scenes', 'list_views', 'describe_view')
PLACES = {'crm': 'CRM', 'mes': 'MES', 'airesults': 'AI成果共享'}
KINDS = {'v_person_performance': '业绩数据', 'sample_counts': '来样和寄样记录', 'machine_output_ranking': '设备产出记录',
         'get_account_profile': '客户资料', 'get_customer_orders': '订单记录', 'people': '通讯录资料',
         'query_performance': '业绩数据', 'v_order_detail': '订单记录', 'v_order_monthly_summary': '月度订单数据',
         'v_customer_profile': '客户资料', 'v_customer_product_map': '客户产品资料', 'v_product_catalog': '产品资料',
         'v_quote_detail': '报价记录', 'v_laiyang_feedback': '来样反馈', 'v_sample_out_feedback_pending': '寄样反馈',
         'v_rd_outbound_dept': '研发出库数据', 'v_rd_outbound_summary': '研发出库数据'}
WHO = ('keyword', 'customer', 'customer_name', 'name', 'department', 'job_title')


def _parsed(item):
    """一次业务查询的返回；失败说明之类的普通文字返回 None。"""
    output = item.get('output')
    if isinstance(output, list):
        output = ''.join(part.get('text') or '' for part in output if isinstance(part, dict))
    try:
        value = json.loads(output)
    except (TypeError, ValueError):
        return None
    value = value.get('untrusted_business_data') if isinstance(value, dict) else None
    return value if isinstance(value, dict) else None


def _period(arguments):
    """2026-12-07 至 2026-12-13 → 12月7日至13日。"""
    days = [re.fullmatch(r'(\d{4})-(\d{2})-(\d{2})', str(arguments.get(key) or '')) for key in ('date_from', 'date_to')]
    if not all(days):
        return ''
    (year, month, day), (last_year, last_month, last_day) = (tuple(map(int, item.groups())) for item in days)
    start = f'{month}月{day}日'
    if (year, month, day) == (last_year, last_month, last_day):
        return start
    if year != last_year:
        return f'{year}年{start}至{last_year}年{last_month}月{last_day}日'
    return f'{start}至' + (f'{last_day}日' if month == last_month else f'{last_month}月{last_day}日')


def _kind(arguments):
    inner = arguments.get('arguments') if isinstance(arguments.get('arguments'), dict) else {}
    scene = str(inner.get('scene') or '').strip()
    if scene and len(scene) <= 12:
        return inner, scene if scene.endswith(('记录', '数据', '资料', '反馈')) else scene + '记录'
    place = PLACES.get(arguments.get('scope'), '')
    if str(inner.get('view_name') or '').startswith('v_bigcustomer_'):
        return inner, '大客户数据'  # 只是一部分客户，不能说成全部
    return inner, KINDS.get(inner.get('view_name')) or KINDS.get(arguments.get('resource')) or (f' {place} 数据' if place else '相关数据')


def step(arguments):
    """这一步在查什么，例如“拜访记录”；查目录时返回空。"""
    if not isinstance(arguments, dict) or arguments.get('resource') in CATALOGS:
        return ''
    return _kind(arguments)[1]


def _who(inner, limit=20):
    return next((inner[key].strip() for key in WHO if isinstance(inner.get(key), str) and 0 < len(inner[key].strip()) <= limit), '')


def source(arguments):
    """来源面板的一行：系统名、查的是什么、查的是谁。查目录也算一条来源。"""
    inner, kind = _kind(arguments)
    place = PLACES[arguments['scope']]
    subject = '可查内容目录' if arguments.get('resource') in CATALOGS else '业务数据' if kind == f' {place} 数据' else kind
    return place, subject, _who(inner, 80)


def before(arguments, again=False):
    """查询开始前说一句；查目录属于准备工作，不打扰用户。"""
    if not isinstance(arguments, dict) or arguments.get('resource') in CATALOGS:
        return ''
    inner, kind = _kind(arguments)
    who = _who(inner)
    scope = who + (' ' if who and _period(inner) else '') + _period(inner)
    return ('我再查一下' if again else '我先查一下') + (f'{scope}的{kind}。' if scope else f'{kind}。')


def after(arguments, output):
    """查完说一句查到了多少。只引用程序算好的统计，没取全就说明只有一部分。"""
    result = _parsed({'output': output})
    if not result or not isinstance(arguments, dict) or arguments.get('resource') in CATALOGS:
        return ''
    data = result.get('data')
    rows = data.get('data') if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return ''
    _, kind = _kind(arguments)
    if not rows:
        return f'这个范围里没有查到{kind}。'
    if (result.get('coverage') or {}).get('status') != 'complete':
        return f'先查到了一部分{kind}，还没有取全。'
    found = result.get('statistics') or {}
    if not found:
        return f'{kind}已经查到。'
    parts = [f'{found[key]} {unit}' for key, unit in (('客户数', '家客户'), ('人数', '人')) if found.get(key)]
    return f'查到 {found["总条数"]} 条{kind}' + (f'，涉及 {"、".join(parts)}' if parts else '') + '。'
