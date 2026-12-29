"""Workbench-side query governance (W31-W35).

Pure rules plus small adapters for:
- W31: future-period business questions must be queried, never asserted empty from memory;
- W32: surface and honour compare_allowed;
- W33: never recompute server-rejected growth rates or cross-period deltas;
- W34: strip change/tone and comparison KPI cards when comparison is not permitted, state reason;
- W35: user_requested_base may only pass through when the user explicitly gave/confirmed the base period.
"""
from __future__ import annotations

import json
import re
from datetime import date, datetime
from typing import Any, Iterable

FUTURE_LOOKUP_RULE = (
    ' 涉及公司内部业绩、销售、净额、订单、出库、回款等事实，只要问题包含今天之后的期间（如未来某月、明年、2027年1月），'
    '同样属于企业数据问题：必须先调用 business_query 实查（首次未读目录时可先读 scope=crm、resource=tools，或直接查 ask_metric/query_performance），'
    '严禁 0 次取数就断言“未来还没开始所以没有净额/订单/数据”。'
    '实查后若返回 future_dated.after_today_orders>0（含尚未到期的未来日期单据），必须如实报出单据张数与金额并说明含未来日期单据，'
    '同时区分销售毛额（query_performance）与销售净额（ask_metric sales_net），不得混用口径；只有实查结果确实为 0 且覆盖完整时才能说范围内没有记录。'
    '即使已经查过单期金额，只要比较许可 compare_allowed=false 或比较结果为 period_equivalent=false，'
    '也不得用基础金额自行相减、换算增长率或拼对比结论来绕过服务端的比较保护。'
)

COMPARE_GUARD_RULE = (
    '当工具结果外层出现 comparison_guard 或其数据内 assessment_permission.compare_allowed=false、'
    'comparison[].compare_allowed=false、period_equivalent=false、growth_rate_percent=null 时：'
    '禁止在正文、Markdown 表格、visual 组件（Kpi、Hero、Rank、BeforeAfter、Waterfall 等）中自行计算或补写增长率、涨跌百分比、环比/同比结论；'
    'period_equivalent=false 且用户已明确指定基期时只可引用服务端原样给出的 diff_amount 与 daily_avg_comparison，且必须说明天数不同不能直接比总量；'
    'compare_allowed=false 时不得把多次单期查询的金额相减充当差额或涨幅，Kpi/Hero 的 change、tone 一律省略，'
    '并用一句话写明不可比原因（如销退关联水位未达最新或存在待核扣减）。'
)

METRIC_SUBSTITUTION_RULE = (
    '指定指标无法给出完整或可用结果时（例如 order_amount 返回 amount=null、local_amount_complete=false、本币覆盖率不足或查询报错），'
    '未经用户当前明确同意，严禁改用其他指标（如 query_performance 出库毛额、sales_net 净额或 product_sales）来替代原指标并给出跨期比较结论、涨跌幅或对比图卡。'
    '此时必须明确回答原指标“数据不完整/无法核实，不能给出对比结论”；如需补充其他指标只能作为单列参考并显著注明指标名称与不可替代关系，'
    '且不得把它包装成原指标的环比/同比/下降幅度。'
    '本币口径报告须用明确术语：直接写“本币缺失、金额不完整、无法对比”，并写明本币覆盖率或缺失单数；'
    '首句结论必须原样包含两个短语：“本币缺失”与“金额不完整，无法对比”（例如：“4月和5月订单金额本币缺失、金额不完整，无法对比”），不要改写为“无法算出”或“不能当作完整”。'
)

METRIC_PRECISION_RULE = (
    '产品口径：用户点名具体单据品名（如“消红光固色剂HY”）问销售额/出库量时，先 crm_resolve_product 解析 product_id，'
    '再调 crm_ask_metric(product_sales) 同时传 product_id 与 doc_name=用户指定的精确品名；首句、主结论与 KPI 必须先报该指定品名过滤后的金额和数量（kg），'
    '内编全量只能另列补充并明确标注“内编全品名合计（非指定品名单独口径）”，严禁把内编全量冒充指定品名结果。'
    '客户与候选：resolve_product 返回 ambiguous_multi_id、doc_name_candidates 或 not_found_for_customer（含 global_candidates）时，'
    '直接列出候选内编/品号/品名（业务名称）并说明该客户名下是否无出库记录，请用户确认具体产品，立即停止继续翻查无关视图，不合并多候选出总额。'
    '特别是 not_found_for_customer 返回后，global_candidates 已含品名（doc_name），严禁再调 list_views、describe_view、query_view 或再次调 resolve_product 补查候选品名，1 次 resolve_product 后直接作答收束（总业务调用不超过 2 次）。'
    '指定品名单独查询时，若手头的 tool 返回未含内编全量数值，不必为“另列内编全量”额外发起第二次 product_sales 查询，可只报指定品名并注明不含内编其他品名。'
    '问某内编/品号“是哪家客户专用/客户分布”（如 T16-HY）时，用 product_sales 配 group_by=customer 查今年 1 月 1 日至最近完整业务日（或用户指定窗口），'
    '直接读取 customer_breakdown 的 customer_name 与 customer_count 列出全部实际出库客户并明确否定单一客户专用，不要只点名第一大客户，也不要用映射表或全历史窗口替代。'
    '生产口径：投料量（mes get_production_summary 的 feed_qty 或 outlier_guard.raw_total，按投料日归集）与完工量（mes get_mo_yield 的 completed_qty，按工单完工归集）'
    '来源与日期口径不同，问投料和完工必须分别调用对应工具、分别按各自工具实返回值列示并说明口径不同，严禁把同一数字写成两个口径。'
    '在问投料和完工时，正文首段（visual 卡片之外）必须直接写出“投料与完工口径不同：投料按投料业务日归集，完工按完工业务日归集，来源不同、不可混同”，不能只把口径说明放在卡片里。'
    
    '产销率标准口径=出库量÷完工量；用户要求“用投料量算产销率”时，明确说明不建议用投料替代完工（口径不同、不能替代），并给出完工口径标准产销率或说明不可比。'
    '短期环比：用户问某几天（如 12月1日到7日）的环比，默认基期为紧邻的前一段等长天数窗口（如 11月24日至30日），'
    '直接调用 query_performance（毛额口径，注明毛额）带 compare=prev、compare_granularity=rolling 一次实查；若服务端给出可比增长率直接引用并注明基期 11月24日至30日，'
    '若为自定义精确基期则用 prev+custom 并传 compare_base_from/to；不要默认选 11月1日至7日自然月初，也不要为默认滚动基期弹表单打断。'
    '逐月边界：sales_net 单次查询不支持 group_by=month（按月分组），用户要“今年每个月的大客户净额”等 12 个月全表时，'
    '不要连发 12 次月度请求硬拼全表；直接说明需要分段/按月拆分（如按季度分段查询）的口径边界，并请用户确认先查哪个季度或分段区间。'
    '来样与寄样：用户问“来样和寄样一共多少单”等未给期间的合并单数问题时，不弹表单追问期间；默认全期（如 2020-01-01 至今天）'
    '分别调用 sample_in_stats 和 sample_out_stats 各一次，分别报出来样单数与寄样单数，明确说明两者业务方向相反、口径独立、不能相加，不提供合计数。'
    '取样权限：取样（内部研发打样领料）与来样、寄样是三类不同业务，严禁混同。当前角色工具目录未提供取样指标/视图权限时，'
    '先查 list_views 搜索取样确认可见范围（如有权限可尝试一次 query_view v_sample_take 以验证权限边界），随后明确回复“当前账号无权限/未开放取样数据查询（权限不足）”，'
    '不要用表单把取样改问来样或寄样，不要输出任何取样单数。'
    '部门默认范围：用户点名“销售一部”等部门问业绩/毛额时，默认包含其下级部门（如江苏区、浙江区）按部门卷折口径统计并注明“含下级部门”，'
    '直接查询并给出数值，不要为了确认下级部门是否计入而弹表单打断。'
)

RETRY_AND_REUSE_RULE = (
    '工具返回“禁止无意义重复查询”或“达到上限”时，严禁再用完全相同的参数重复调用同一资源，'
    '必须先按错误码提示修正起止日期、粒度或筛选范围后再查，或基于已有依据作答。'
    '工具结果带 result_reused=true 表示本次参数与同一会话前序查询完全一致、直接复用了已有数据版本快照（不是未查询）；'
    '引用该数据照常写来源与口径，无需为同一问题反复重查；但只要用户改变期间、部门、人员、客户或指标范围，必须重新发起查询，不得拿旧参数结果顶替。'
)

VISUAL_COMPARE_RULE = (
    'change 与涨跌 tone 只在服务端明确给出可比增长率（compare_allowed 未为 false 且 comparison 返回非空 growth_rate_percent）时填写；'
    '收到 comparison_guard 或 compare_allowed=false 或 period_equivalent=false 时，严禁写 change、涨跌 tone 或差额 KPI 卡片，'
    '卡片只展示单期实查数值，并用 note（如「口径待核不可比」）或 TextCallout 写明不可比原因。'
)

COMPARISON_GUARD_INSTRUCTION = (
    '比较许可保护（系统规则，优先于排版习惯）：当前查询的服务端比较许可未放开或期间不等长。'
    '严禁根据基础金额重新计算差额、增长率、日均涨幅或“较上期多/少多少”，禁止在正文、表格或 KPI 卡片里补写被服务端置空的增长率。'
)

_BUSINESS_TERMS = re.compile(r'销售|业绩|净额|毛利|出库|订单|回款|收入|发货|实销|产值|产量')
_NO_DATA_CLAIM = re.compile(
    r'(?:没有|尚无|未有|不存在|暂无|查不到|还没有)(?:该|这个|相关)?(?:月的|期间的)?[^。；\n]{0,10}?(?:数据|净额|订单|业绩|出库|金额)'
    r'|(?:还没有|尚未|暂未)(?:开始|产生|发生|录入)')
_COMPARE_KPI_LABEL = re.compile(r'较|同比|环比|比上|比去年|比上月|比较|差额|涨跌|变化')
_FORBID_CLAUSE_RES = [
    re.compile(r'(?:同比|环比|较上期|较上月|较去年同期|较去年|较上年|比上月|比去年|相比).{0,60}(?:增长|下降|减少|增加|多|少|差)\s*[+＋−\-]?\d+(?:\.\d+)?\s*%?'),
    re.compile(r'(?:增长|下降|减少|增加|涨幅|跌幅|增幅|降幅|增长率)\s*(?:为|达|约|了|[:：])?\s*[+＋−\-]?\d+(?:\.\d+)?\s*%'),
    re.compile(r'[+＋−\-]\d+(?:\.\d+)?\s*%'),
    re.compile(r'(?:较|比|相对)[^。；\n]{0,16}(?:多|少|增加|减少|高|低)\s*[+＋−\-]?\d+(?:\.\d+)?\s*(?:万|千|百)?\s*元'),
]
_FORBID_DIFF_RES = [
    re.compile(r'(?:较|比|相比|差额|净增|减少|增加|少)\s*[+＋−\-]?\d+(?:\.\d+)?\s*(?:万|千)?\s*元[^。；\n]{0,12}'),
    re.compile(r'[+＋−\-]\d+(?:\.\d+)?\s*(?:万|千)?\s*元'),
]


def _to_float(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def is_future_business_question(text: str, today: date | None = None) -> bool:
    """True when a question asks company business metrics for a period/day after the current date."""
    if not isinstance(text, str) or not text.strip() or not _BUSINESS_TERMS.search(text):
        return False
    today = today or date.today()
    # Full dates: 2026年12月31日 / 2026-12-31 / 2026/12/31
    full_dates: list[date] = []
    for y, m, d in re.findall(r'(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?', text):
        try:
            full_dates.append(date(int(y), int(m), int(d)))
        except ValueError:
            continue
    for y, m, d in re.findall(r'(?<![\d-])(20\d{2})[-/](\d{1,2})[-/](\d{1,2})(?![\d-])', text):
        try:
            full_dates.append(date(int(y), int(m), int(d)))
        except ValueError:
            continue
    for d0 in full_dates:
        if d0 > today:
            return True
    # Bare month-day (e.g. 12月31日出库量) -> current calendar year
    masked = re.sub(r'20\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日?', ' ', text)
    masked = re.sub(r'(?<![\d-])20\d{2}[-/]\d{1,2}[-/]\d{1,2}(?![\d-])', ' ', masked)
    for m, d in re.findall(r'(?<![\d月])(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|号)', masked):
        try:
            if date(today.year, int(m), int(d)) > today:
                return True
        except ValueError:
            continue
    # Year-month granularity: YYYY年M月 / YYYY-MM / YYYY/M strictly after current month
    for y, m in re.findall(r'(20\d{2})\s*年\s*(\d{1,2})\s*月', text):
        if (int(y), int(m)) > (today.year, today.month):
            return True
    for y, m in re.findall(r'(?<![\d-])(20\d{2})\s*[-/]\s*(\d{1,2})(?![\d/-])', text):
        if (int(y), int(m)) > (today.year, today.month):
            return True
    for y in re.findall(r'(20\d{2})\s*年(?!\s*\d)', text):
        if int(y) > today.year:
            return True
    if re.search(r'明天|明日|后天|大后天|明年|下个?月|下季度|未来(?:\d+|[一二三四五六七八九十]+)?(?:个月|月|天|年|季度)?', text):
        return True
    return False


def has_no_data_assertion(text: str) -> bool:
    return bool(isinstance(text, str) and _NO_DATA_CLAIM.search(text))


# ---------------------------------------------------------------------------
# W35 user_requested_base verification
# ---------------------------------------------------------------------------

def _base_dates_from_args(args: dict) -> tuple[date | None, date | None]:
    b1, b2 = args.get('compare_base_from'), args.get('compare_base_to')
    try:
        return (date.fromisoformat(str(b1)) if b1 else None,
                date.fromisoformat(str(b2)) if b2 else None)
    except ValueError:
        return None, None


_CONFIRM_ONLY_RE = re.compile(
    r'^(?:请)?(?:确认|是的?|对|好的?|可以|行|就按(?:这个|前述|上面)?|同意|按你(?:说的|建议)?)(?:[，,。.\s!！].*)?$')


def _user_base_windows(text: str, today: date) -> list[tuple[date, date, str]]:
    """Extract user-stated base windows: (b1, b2, kind) where kind is full_month/exact_range/named_month_only."""
    import calendar
    out: list[tuple[date, date, str]] = []
    if not isinstance(text, str) or not text:
        return out

    def add(b1, b2, kind):
        item = (b1, b2, kind)
        if b1 <= b2 and item not in out:
            out.append(item)

    # 1. Explicit ISO / slash date ranges: 2025-12-01 至 2025-12-31 (separator keywords or spaced hyphen)
    iso_sep = r'(?:\s*(?:至|到|~|～|—|–)\s*|\s+-\s+)'
    iso_rx = re.compile(
        r'(?<![\d-])(20\d{2})[-/](\d{1,2})[-/](\d{1,2})' + iso_sep +
        r'(?:((?:20\d{2}))[-/](\d{1,2})[-/](\d{1,2}))')
    for m in iso_rx.finditer(text):
        try:
            add(date(int(m.group(1)), int(m.group(2)), int(m.group(3))),
                date(int(m.group(4)), int(m.group(5)), int(m.group(6))), 'exact_range')
        except ValueError:
            pass
    iso_hy_rx = re.compile(
        r'(?<![\d-])(20\d{2}-\d{1,2}-\d{1,2})\s*(?:-|—|–|~|～)\s*(20\d{2}-\d{1,2}-\d{1,2})(?![\d-])')
    for m in iso_hy_rx.finditer(text):
        try:
            add(date.fromisoformat(m.group(1)), date.fromisoformat(m.group(2)), 'exact_range')
        except ValueError:
            pass

    # 2. Chinese date ranges with year: 2025年12月1日至15日 / 2025年12月1-15日 / 2025年12月1日至2025年12月15日
    cn_rx = re.compile(
        r'(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?\s*'
        r'(?:至|到|~|～|—|–|-)\s*(?:(20\d{2})\s*年\s*)?(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*日?')
    for m in cn_rx.finditer(text):
        y1, m1, d1 = int(m.group(1)), int(m.group(2)), int(m.group(3))
        y2 = int(m.group(4)) if m.group(4) else y1
        m2 = int(m.group(5)) if m.group(5) else m1
        d2 = int(m.group(6))
        try:
            add(date(y1, m1, d1), date(y2, m2, d2), 'exact_range')
        except ValueError:
            pass

    # 3. Month expressions: 去年12月 / 去年12月全月 / 2025年12月 / 2025-12
    month_hits: list[tuple[int, int, int, int]] = []
    for m in re.finditer(r'(?:去年|上年|上一年)\s*(\d{1,2})\s*月', text):
        month_hits.append((today.year - 1, int(m.group(1)), m.start(), m.end()))
    for m in re.finditer(r'今年\s*(\d{1,2})\s*月', text):
        month_hits.append((today.year, int(m.group(1)), m.start(), m.end()))
    for m in re.finditer(r'(20\d{2})\s*年\s*(\d{1,2})\s*月', text):
        month_hits.append((int(m.group(1)), int(m.group(2)), m.start(), m.end()))
    for m in re.finditer(r'(?<![\d-])(20\d{2})\s*[-/]\s*(\d{1,2})(?![\d/-])', text):
        month_hits.append((int(m.group(1)), int(m.group(2)), m.start(), m.end()))

    for y, m, s0, e0 in month_hits:
        if not (1 <= m <= 12):
            continue
        b1 = date(y, m, 1)
        b2 = date(y, m, calendar.monthrange(y, m)[1])
        local_after = text[e0:e0 + 10]
        local_before = text[max(0, s0 - 4):s0]
        full_wording = bool(re.match(r'\s*(?:的)?\s*(?:全月|整月|整个月)', local_after)
                            or re.search(r'(?:全月|整月)\s*$', local_before))
        add(b1, b2, 'full_month' if full_wording else 'named_month_only')
    return out


def verify_user_base(args: dict, user_texts: Iterable[str], today: date | None = None,
                     current_text: str | None = None) -> tuple[bool, dict, str]:
    """W35: bind custom base period to the CURRENT user request (plus explicit short confirmations).

    - compare='custom' is never valid; guidance is compare='prev' (or 'yoy') + compare_granularity='custom'.
    - Base year-month, start/end dates and month boundaries must match user wording exactly:
      wrong year, wrong month-end, arbitrary equal-length wrong window, and stale earlier turns all fail.
    - On failure user_requested_base is stripped in the returned cleaned copy and caller MUST block execution.
    """
    args = dict(args or {})
    today = today or date.today()
    guidance = ("正确用法：compare='prev'（或 'yoy'）配 compare_granularity='custom'，并传 compare_base_from 与 compare_base_to；"
                "user_requested_base='yes' 仅在用户当前请求明确要求该基期时传入，且基期起止必须与用户指定完全一致。")

    def fail(message: str) -> tuple[bool, dict, str]:
        cleaned = dict(args)
        cleaned.pop('user_requested_base', None)
        return False, cleaned, message

    if args.get('compare') == 'custom':
        return fail('W35：compare 参数不支持 custom；' + guidance)

    raw_urb = args.get('user_requested_base')
    urb_str = str(raw_urb).strip().lower() if raw_urb is not None else ''
    requested_flag = urb_str in ('1', 'true', 'yes', 'y', '是')
    gran = str(args.get('compare_granularity') or '').strip().upper()
    cmp_mode = str(args.get('compare') or '').strip().lower()
    b1_raw, b2_raw = args.get('compare_base_from'), args.get('compare_base_to')
    has_base_param = bool(b1_raw or b2_raw or gran == 'CUSTOM' or raw_urb not in (None, ''))

    if not has_base_param:
        return True, args, ''

    b1, b2 = _base_dates_from_args(args)
    if cmp_mode not in ('prev', 'yoy', '') or gran not in ('CUSTOM', '') or b1 is None or b2 is None or b1 > b2:
        return fail(
            'W35：自定义比较基期参数组合不完整或不合法（需 compare=prev/yoy、compare_granularity=custom、'
            '合法 compare_base_from/compare_base_to，且禁止 compare=custom）；' + guidance)

    if urb_str and not requested_flag:
        return fail(f'W35：user_requested_base 仅可传 yes 或留空，当前值={raw_urb!r}；' + guidance)

    hist = [t.strip() for t in (user_texts or []) if isinstance(t, str) and t.strip()]
    if current_text is not None and str(current_text).strip():
        cur = str(current_text).strip()
        prior = hist[:-1] if (hist and hist[-1].strip() == cur) else list(hist)
    else:
        cur = hist[-1] if hist else ''
        prior = hist[:-1] if hist else []
    texts = [cur] if cur else []
    if cur and len(cur) <= 40 and _CONFIRM_ONLY_RE.match(cur) and prior:
        texts.append(prior[-1])
    joined = '\n'.join(texts)

    windows = _user_base_windows(joined, today)
    p1_raw, p2_raw = args.get('date_from') or args.get('period_from'), args.get('date_to') or args.get('period_to')
    try:
        p1, p2 = date.fromisoformat(str(p1_raw)), date.fromisoformat(str(p2_raw))
        cur_days = (p2 - p1).days + 1
    except (ValueError, TypeError):
        cur_days = None
    base_days = (b2 - b1).days + 1
    unequal = cur_days is not None and cur_days != base_days

    base_ok = False
    for wb1, wb2, kind in windows:
        if wb1 != b1 or wb2 != b2:
            continue
        if kind in ('full_month', 'exact_range'):
            base_ok = True
            break
        if kind == 'named_month_only' and not unequal:
            base_ok = True
            break

    if not base_ok:
        return fail(
            f'W35：未在用户当前请求中核实到明确指定比较基期 {b1.isoformat()}~{b2.isoformat()}'
            '（要求完整年月匹配，全月须为当月1日至月末最后一天，指定起止日须完全一致；不等长比较需用户明确说全月/整月或明确起止日期，'
            '禁止套用旧轮残留基期、错误年份、错误月末日或任意等长错窗）。已阻止本次执行，请向用户澄清基期或改用明确的同期比较粒度；'
            + guidance)

    return True, args, ''


# ---------------------------------------------------------------------------
# W32/W33/W34 guard extraction and merging
# ---------------------------------------------------------------------------

def _balanced_text(s: str) -> bool:
    return s.count('（') == s.count('）') and s.count('(') == s.count(')')


def _summarize_reason(raw: Any) -> list[str]:
    """Turn verbose upstream reason text into complete, short Chinese phrases.

    Never slice fixed character counts (which used to leave dangling fragments such
    as half a parenthesis). Extract structured short labels per clause; only fall
    back to whole, balanced clauses when no known category matched.
    """
    text = re.sub(r'\s+', ' ', str(raw or '')).replace('`', '').strip()
    if not text:
        return []
    specific: list[str] = []
    fallback: list[str] = []

    def add(lst: list[str], item: str) -> None:
        if item and item not in lst:
            lst.append(item)

    for clause in re.split(r'[；;\n]', text):
        c = clause.strip(' ；;，,。')
        if not c:
            continue
        if '关联水位' in c:
            add(specific, '关联水位非最新')
            continue
        if '候选估算扣减' in c or '高置信候选' in c:
            m = re.search(r'(\d+)\s*张', c)
            add(specific, f'存在 {m.group(1)} 张高置信候选估算扣减未经权威凭证确认' if m
                else '存在高置信候选估算扣减未经权威凭证确认')
            continue
        if '无明确原单' in c:
            scope = '全公司同期' if '全公司' in c else '本范围内'
            m = re.search(r'(\d+)\s*张', c)
            add(specific, f'{scope}有 {m.group(1)} 张销退/折扣无明确原单待核' if m
                else f'{scope}存在销退/折扣无明确原单待核')
            continue
        if '归属缺失' in c:
            add(specific, '存在已匹配原单但归属缺失的记录')
            continue
        if '归属' in c and ('名单' in c or '冻结' in c or '不一致' in c or '待' in c):
            add(specific, '存在归属名单或归属口径待确认事项')
            continue
        if (len(c) <= 60 and _balanced_text(c)
                and not c.endswith(('的', '与', '和', '及', '未', '无', '（', '（含'))):
            add(fallback, c)

    out = specific or fallback
    return out[:4] or ['存在影响跨期比较口径的待核事项']


def _build_reason_text(clean_reasons: list[str], compare_allowed_false: bool) -> str:
    items = list(clean_reasons)
    perm_item = '服务端比较许可 compare_allowed=false' if compare_allowed_false else ''
    if perm_item and perm_item not in items:
        items.append(perm_item)
    if len(items) > 3 and perm_item:
        head = [x for x in items if x != perm_item][:2]
        return '；'.join(head + [perm_item])
    return '；'.join(items[:3]) or '服务端比较许可未放开'


def guard_from_result(resource: str, data: Any) -> dict | None:
    if resource not in ('ask_metric', 'query_performance') or not isinstance(data, dict):
        return None
    perm = data.get('assessment_permission') or {}
    comp = data.get('comparison')
    comp_items = [c for c in comp if isinstance(c, dict)] if isinstance(comp, list) else []
    reasons: list[str] = []
    allowed_growth: list[float] = []
    allowed_diffs: list[float] = []
    compare_allowed_false = perm.get('compare_allowed') is False
    if compare_allowed_false and perm.get('reason'):
        reasons.append(str(perm['reason']))

    forbid_growth = False
    forbid_diff = False
    period_equiv_false = False

    for item in comp_items:
        if item.get('compare_allowed') is False:
            compare_allowed_false = True
            forbid_diff = True
            forbid_growth = True
            if item.get('compare_reason') or item.get('reason'):
                reasons.append(str(item.get('compare_reason') or item.get('reason')))
        if item.get('period_equivalent') is False:
            period_equiv_false = True
            forbid_growth = True
            reasons.append('比较基期与本期天数或口径不对等（period_equivalent=false）')
        g = _to_float(item.get('growth_rate_percent'))
        d = _to_float(item.get('diff_amount'))
        if d is not None and item.get('period_equivalent') is False and item.get('compare_allowed') is not False:
            allowed_diffs.append(d)
        if g is not None and item.get('scope_equivalent') is not False:
            allowed_growth.append(g)
        elif item.get('growth_rate_percent') is None and (item.get('compare_allowed') is False or period_equiv_false):
            forbid_growth = True
        if item.get('scope_equivalent') is False or item.get('scope_equivalence_warning'):
            forbid_growth = True
            reasons.append('比较范围口径不完全对等（scope_equivalent=false），不可直接引用增长率')

    if compare_allowed_false:
        forbid_growth = True
        forbid_diff = True

    if not (forbid_growth or forbid_diff or period_equiv_false):
        return None

    clean_reasons: list[str] = []
    for r in reasons:
        for item in _summarize_reason(r):
            if item not in clean_reasons:
                clean_reasons.append(item)
    metric_id = data.get('metric') if resource == 'ask_metric' else 'gross'
    return {
        'compare_allowed': not compare_allowed_false,
        'forbid_growth_rate': bool(forbid_growth),
        'forbid_extra_diff': bool(forbid_diff),
        'period_equivalent': not period_equiv_false,
        'reasons': clean_reasons[:4],
        'reason_text': _build_reason_text(clean_reasons, compare_allowed_false),
        'allowed_growth_rates': sorted(set(round(g, 2) for g in allowed_growth)),
        'allowed_diffs': sorted(set(round(d, 2) for d in allowed_diffs)),
        'metric': str(metric_id or ''),
        'instruction': COMPARISON_GUARD_INSTRUCTION,
        'metric_substitution_block': False,
    }


def merge_guard(current: dict | None, incoming: dict | None) -> dict | None:
    if not incoming:
        return current
    if not current:
        out = dict(incoming)
        out['reasons'] = list(incoming.get('reasons') or [])
        out['allowed_growth_rates'] = list(incoming.get('allowed_growth_rates') or [])
        return out
    out = dict(current)
    out['compare_allowed'] = bool(current.get('compare_allowed')) and bool(incoming.get('compare_allowed'))
    out['forbid_growth_rate'] = bool(current.get('forbid_growth_rate')) or bool(incoming.get('forbid_growth_rate'))
    out['forbid_extra_diff'] = bool(current.get('forbid_extra_diff')) or bool(incoming.get('forbid_extra_diff'))
    out['period_equivalent'] = bool(current.get('period_equivalent', True)) and bool(incoming.get('period_equivalent', True))
    reasons = list(current.get('reasons') or [])
    for r in incoming.get('reasons') or []:
        if r not in reasons:
            reasons.append(r)
    out['reasons'] = reasons[:4]
    out['reason_text'] = _build_reason_text(out['reasons'], not out['compare_allowed'])
    out['allowed_growth_rates'] = sorted(set(
        list(current.get('allowed_growth_rates') or []) + list(incoming.get('allowed_growth_rates') or [])))
    out['allowed_diffs'] = sorted(set(
        list(current.get('allowed_diffs') or []) + list(incoming.get('allowed_diffs') or [])))
    out['instruction'] = COMPARISON_GUARD_INSTRUCTION
    out['metric_substitution_block'] = bool(current.get('metric_substitution_block')) or bool(incoming.get('metric_substitution_block'))
    if incoming.get('metric_substitution_block') and incoming.get('reason_text'):
        out['reason_text'] = str(incoming['reason_text'])
    return out


# ---------------------------------------------------------------------------
# Final answer output guard (visual DSL + prose clauses)
# ---------------------------------------------------------------------------

def _find_matching_brace(line: str, start: int) -> int:
    depth = 0
    in_str = False
    escaped = False
    for i in range(start, len(line)):
        ch = line[i]
        if in_str:
            if escaped:
                escaped = False
            elif ch == '\\':
                escaped = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0:
                return i
    return -1


def _split_top_level_commas(s: str) -> list[str]:
    parts, cur = [], []
    depth = 0
    in_str = False
    escaped = False
    for ch in s:
        if in_str:
            cur.append(ch)
            if escaped:
                escaped = False
            elif ch == '\\':
                escaped = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
            cur.append(ch)
        elif ch in '{[':
            depth += 1
            cur.append(ch)
        elif ch in '}]':
            depth -= 1
            cur.append(ch)
        elif ch == ',' and depth == 0:
            parts.append(''.join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    tail = ''.join(cur).strip()
    if tail:
        parts.append(tail)
    return parts


def _clean_options_map(map_str: str) -> str:
    inner = map_str[1:-1].strip()
    if not inner:
        return '{}'
    pairs = _split_top_level_commas(inner)
    has_change = any(re.match(r'^\s*["\']?change["\']?\s*:', p) for p in pairs)
    kept = []
    for p in pairs:
        m = re.match(r'^\s*["\']?(\w+)["\']?\s*:\s*(.*)$', p, re.S)
        if not m:
            kept.append(p)
            continue
        key, val = m.group(1), m.group(2).strip()
        if key == 'change':
            continue
        if key == 'tone' and has_change and val in ('"good"', '"bad"', "'good'", "'bad'"):
            continue
        kept.append(p)
    return '{' + ', '.join(kept) + '}'


def _remove_var_from_arrays(text: str, var: str) -> str:
    def repl(m):
        inner = m.group(1)
        items = [x.strip() for x in inner.split(',') if x.strip()]
        items = [x for x in items if x != var]
        return '[' + ', '.join(items) + ']'
    prev = None
    while prev != text:
        prev = text
        text = re.sub(r'\[([A-Za-z0-9_,\s]*)\]', repl, text)
    return text


def sanitize_visual_lines(block: str, guard: dict) -> tuple[str, list[str]]:
    lines = block.splitlines()
    removed_notes: list[str] = []
    strict_diff = not bool(guard.get('compare_allowed', True))

    drop_vars: set[str] = set()
    new_lines: list[str] = []
    item_re = re.compile(r'^\s*(\w+)\s*=\s*(Kpi|Hero|Waterfall|BeforeAfter)\((.*)$')
    for line in lines:
        m = item_re.match(line)
        if m and guard.get('forbid_growth_rate'):
            var, kind, rest = m.group(1), m.group(2), m.group(3)
            if kind in ('Waterfall', 'BeforeAfter') and strict_diff:
                drop_vars.add(var)
                removed_notes.append(kind)
                continue
            if kind in ('Kpi', 'Hero') and strict_diff:
                label_m = re.search(r'"([^"]*)"', rest)
                label = label_m.group(1) if label_m else ''
                if _COMPARE_KPI_LABEL.search(label):
                    drop_vars.add(var)
                    removed_notes.append(label)
                    continue
        new_lines.append(line)

    changed = True
    while changed:
        changed = False
        for line in list(new_lines):
            vm = re.match(r'^\s*(\w+)\s*=\s*Kpis\(\s*\[([A-Za-z0-9_,\s]*)\]\s*\)', line)
            if vm:
                refs = [x.strip() for x in vm.group(2).split(',') if x.strip()]
                if not refs or all(r in drop_vars for r in refs):
                    if vm.group(1) not in drop_vars:
                        drop_vars.add(vm.group(1))
                        changed = True
                    new_lines.remove(line)

    cleaned: list[str] = []
    for line in new_lines:
        for v in drop_vars:
            line = _remove_var_from_arrays(line, v)
        if re.match(r'^\s*\w+\s*=\s*(Kpi|Hero|Rank)\(', line):
            pos = 0
            out = []
            while True:
                b = line.find('{', pos)
                if b < 0:
                    out.append(line[pos:])
                    break
                end = _find_matching_brace(line, b)
                if end < 0:
                    out.append(line[pos:])
                    break
                out.append(line[pos:b])
                out.append(_clean_options_map(line[b:end + 1]))
                pos = end + 1
            line = ''.join(out)
        cleaned.append(line)
    return '\n'.join(cleaned), removed_notes


def _clause_forbidden(clause: str, guard: dict) -> bool:
    if not guard.get('forbid_growth_rate'):
        return False
    if '%' not in clause and guard.get('period_equivalent') is False and guard.get('allowed_diffs'):
        nums = [float(x) for x in re.findall(r'(?<!\d)\d+(?:\.\d+)?', clause)]
        if any(abs(n - d) < 0.01 or abs(n / 10000.0 - d) < 0.01 for d in guard['allowed_diffs'] for n in nums):
            return False
    allowed = guard.get('allowed_growth_rates') or []
    pcts = re.findall(r'(\d+(?:\.\d+)?)\s*%', clause)
    if pcts and all(any(abs(float(p) - a) < 0.005 for a in allowed) for p in pcts) and not re.search(r'[+＋−\-]\d+(?:\.\d+)?\s*%', clause):
        return False
    comparison_signal = re.search(
        r'同比|环比|较上|较去年|比上年|比上月|比去年|相比|增长率|涨幅|跌幅|增幅|降幅|下降|上涨|下滑|减少|增加|[+＋−\-]\d+(?:\.\d+)?\s*%', clause)
    if not comparison_signal:
        return False
    for pat in _FORBID_CLAUSE_RES:
        if pat.search(clause):
            return True
    if guard.get('forbid_extra_diff'):
        for pat in _FORBID_DIFF_RES:
            if pat.search(clause):
                return True
    return False


_TABLE_SEP_RE = re.compile(r'[\s|:\-]+')


def _clean_table_row(line: str, guard: dict) -> tuple[str, int]:
    """Blank forbidden growth/diff data cells in Markdown tables while preserving pipes and absolute amounts."""
    if _TABLE_SEP_RE.fullmatch(line) or '|' not in line:
        return line, 0
    cells = line.split('|')
    # leading/trailing pipe yield empty outer segments; interior cells carry data
    interior = cells[1:-1] if line.rstrip().endswith('|') else cells[1:]
    # Header rows (no digits, or purely label cells) stay readable; only data cells with numbers are blanked.
    n = 0
    for idx in range(len(interior)):
        cell = interior[idx]
        stripped = cell.strip()
        if not stripped or not re.search(r'\d', stripped):
            continue
        pcts = re.findall(r'(\d+(?:\.\d+)?)\s*%', stripped)
        allowed_pct = guard.get('allowed_growth_rates') or []
        if '%' in stripped:
            ok_pct = bool(pcts) and all(any(abs(float(p) - a) < 0.005 for a in allowed_pct) for p in pcts) and not re.search(r'[+＋−\-]\d+(?:\.\d+)?\s*%', stripped)
            if not ok_pct:
                interior[idx] = ' — '
                n += 1
                continue
        if guard.get('forbid_extra_diff') and re.search(r'[+＋−-]\s*\d', stripped):
            allowed_diffs = guard.get('allowed_diffs') or []
            nums = [abs(float(x)) for x in re.findall(r'\d+(?:\.\d+)?', stripped)]
            ok_diff = any(abs(v - d) < 0.01 or abs(v - d / 10000.0) < 0.01 for v in nums for d in allowed_diffs)
            if not ok_diff:
                interior[idx] = ' — '
                n += 1
    if not n:
        return line, 0
    if line.rstrip().endswith('|'):
        cells[1:-1] = interior
    else:
        cells[1:] = interior
    return '|'.join(cells), n


def _strip_forbidden_from_prose(prose: str, guard: dict) -> tuple[str, int]:
    dropped = 0
    out_paras: list[str] = []
    for para in prose.split('\n'):
        if not para.strip():
            out_paras.append(para)
            continue
        if para.lstrip().startswith('|'):
            cleaned_line, ncells = _clean_table_row(para, guard)
            dropped += ncells
            out_paras.append(cleaned_line)
            continue
        kept: list[str] = []
        for m in re.finditer(r'[^。；;]+[。；;]?', para):
            piece = m.group(0)
            core = piece.rstrip('。；;')
            if _clause_forbidden(core, guard):
                dropped += 1
            else:
                kept.append(piece)
        out_paras.append(''.join(kept))
    text = '\n'.join(out_paras)
    text = re.sub(r'\n{3,}', '\n\n', text).strip()
    text = re.sub(r'[，,]\s*。', '。', text)
    text = re.sub(r'^(?:，|,|\s)+', '', text, flags=re.M)
    return text, dropped


_FUTURE_ZERO_CLAIM = re.compile(
    r'(?:净额|销售额|业绩|出库量|订单金额|金额)[^。；\n]{0,8}(?:为|是|：|:)\s*(?:0(?:\.0+)?\s*(?:元|kg|千克|单|笔|张)?|零)'
)


def sanitize_unverified_future_prose(prose: str) -> tuple[str, int]:
    kept: list[str] = []
    removed = 0
    for para in prose.split('\n'):
        buf: list[str] = []
        for s in re.findall(r'[^。！？\n]+[。！？]?', para):
            if _NO_DATA_CLAIM.search(s) or _FUTURE_ZERO_CLAIM.search(s):
                removed += 1
            else:
                buf.append(s)
        kept.append(''.join(buf) if buf else '')
    result = '\n'.join(kept)
    result = re.sub(r'\n{3,}', '\n\n', result).strip()
    return result, removed


_VISUAL_FENCE_RE = re.compile(r'```visual[^\n]*\n.*?```', re.S)


def apply_finish_guard(text: str, *, business_queried: bool, guard: dict | None,
                       future_question: bool = False) -> tuple[str, dict]:
    """Deterministic final guard run at answer persistence; returns (text, audit_report).

    Handles every visual fence and interleaved prose segment (including Markdown tables).
    Returns original text byte-for-byte when no rule fires.
    """
    report = {'future_assertion_removed': 0, 'visual_items_removed': 0, 'prose_clauses_removed': 0,
              'table_cells_removed': 0, 'guard_note_added': False}
    if not isinstance(text, str) or not text:
        return text, report
    if not guard and (business_queried or not future_question):
        return text, report

    pieces = _VISUAL_FENCE_RE.split(text)
    fences = _VISUAL_FENCE_RE.findall(text)
    future_removed = n_clauses = n_cells = n_vis = 0
    new_pieces: list[str] = []
    for seg in pieces:
        if not business_queried and future_question and seg.strip():
            seg, fn = sanitize_unverified_future_prose(seg)
            future_removed += fn
        if guard and guard.get('forbid_growth_rate') and seg.strip():
            out_lines = []
            for ln in seg.split('\n'):
                if ln.lstrip().startswith('|'):
                    cleaned_row, k = _clean_table_row(ln, guard)
                    n_cells += k
                    out_lines.append(cleaned_row)
                elif ln.strip():
                    cleaned_ln, c_n = _strip_forbidden_from_prose(ln, guard)
                    n_clauses += c_n
                    if cleaned_ln.strip():
                        out_lines.append(cleaned_ln)
                else:
                    out_lines.append(ln)
            seg = '\n'.join(out_lines)
        new_pieces.append(seg)

    new_fences: list[str] = []
    for block in fences:
        if guard and guard.get('forbid_growth_rate'):
            lines = block.split('\n')
            cleaned_inner, removed_items = sanitize_visual_lines('\n'.join(lines[1:-1]), guard)
            n_vis += len(removed_items)
            block = lines[0] + '\n' + cleaned_inner + '\n' + lines[-1]
        new_fences.append(block)

    report['future_assertion_removed'] = future_removed
    report['prose_clauses_removed'] = n_clauses
    report['table_cells_removed'] = n_cells
    report['visual_items_removed'] = n_vis

    if future_question and not business_queried and new_pieces:
        notice = '本次未完成业务系统实查，无法核实上述未来期间实际业务数据；需先查询 CRM 实查后才能确认具体单据与金额。'
        if '未完成业务系统实查' not in new_pieces[0]:
            new_pieces[0] = notice + ('\n\n' + new_pieces[0] if new_pieces[0].strip() else '')

    if guard and guard.get('forbid_growth_rate'):
        reason_text = guard.get('reason_text') or '服务端比较许可未放开'
        plain_prose = '\n'.join(new_pieces)
        already_reason = any(k in plain_prose for k in ('不可比', '不支持直接比较', '不能直接比较', '比较许可', 'compare_allowed', '未经用户同意'))
        if (n_clauses or n_cells or n_vis) or not already_reason:
            if guard.get('metric_substitution_block'):
                note = '口径说明：指定指标（订单金额）本币覆盖不完整，未经用户同意改用其他指标得出的跨期比较结论与趋势卡片不予输出；替代指标如需参考只能单列说明。'
            else:
                note = f'比较口径说明：{reason_text}；按系统比较许可，本次不输出跨期增长率与红绿趋势标记。'
            new_pieces[0] = (new_pieces[0].rstrip() + '\n\n' + note + '\n\n') if new_pieces[0].strip() else (note + '\n\n')
            report['guard_note_added'] = True

    if not any(report.values()):
        return text, report
    rebuilt: list[str] = []
    for i, seg in enumerate(new_pieces):
        rebuilt.append(seg)
        if i < len(new_fences):
            rebuilt.append(new_fences[i])
    combined = ''.join(rebuilt)
    combined = re.sub(r'\n{3,}', '\n\n', combined).strip()
    return combined, report


def guard_for_finish_from_events(db, run_id: str, conversation_id: str | None,
                                 current_input_text: str = '') -> tuple[bool, dict | None, bool]:
    """Collect (business_queried, merged_guard, future_question) for _finish using existing tables only."""
    q_row = db.execute('SELECT count(*) FROM ai_business_queries WHERE run_id=%s', (run_id,)).fetchone()
    biz_count = int(q_row[0] or 0)
    guard = None
    decoder = json.JSONDecoder()
    ordered_calls: list[tuple[str, dict, dict]] = []

    def collect(rows, track_order=False):
        nonlocal guard
        for row in rows:
            ev = row[0]
            if not isinstance(ev, dict) or ev.get('text') != '已查询业务数据' or not isinstance(ev.get('detail'), str):
                continue
            try:
                args, end = decoder.raw_decode(ev['detail'])
                res = json.loads(ev['detail'][end:].strip())['untrusted_business_data']
            except (ValueError, KeyError, TypeError):
                continue
            resource = str(args.get('resource') or '')
            inner_args = args.get('arguments') if isinstance(args.get('arguments'), dict) else {}
            if track_order:
                ordered_calls.append((resource, inner_args, res.get('data') if isinstance(res.get('data'), dict) else {}))
            g = guard_from_result(resource, res.get('data'))
            if g:
                guard = merge_guard(guard, g)

    collect(db.execute(
        "SELECT payload->'progress' FROM ai_run_events WHERE run_id=%s "
        "AND payload->'progress'->>'kind'='tool' AND payload->'progress'->>'text'='已查询业务数据' ORDER BY seq",
        (run_id,)).fetchall(), track_order=True)
    # Follow-up answers that make no fresh business query may recompute from earlier session figures:
    # in that specific case also honour earlier receipts from the same conversation.
    if conversation_id and biz_count == 0:
        collect(db.execute(
            "SELECT payload->'progress' FROM ai_run_events WHERE run_id IN "
            "(SELECT id FROM task_runs WHERE conversation_id=%s AND id<>%s) AND payload->'progress'->>'kind'='tool' "
            "AND payload->'progress'->>'text'='已查询业务数据' ORDER BY seq",
            (conversation_id, run_id)).fetchall())
    # W33 metric substitution protection: order_amount incomplete -> later substitute metric comparison without user consent
    first_incomplete_idx = None
    sub_res = None
    for idx, (res_name, iargs, d) in enumerate(ordered_calls):
        if first_incomplete_idx is None:
            if (res_name == 'ask_metric' and iargs.get('metric_id') == 'order_amount'
                    and isinstance(d, dict) and (d.get('local_amount_complete') is False
                                                 or (d.get('amount') is None and isinstance(d.get('coverage'), dict)))):
                first_incomplete_idx = idx
            continue
        if res_name == 'query_performance' or (res_name == 'ask_metric' and iargs.get('metric_id') in ('sales_net', 'product_sales', 'person_performance')):
            sub_res = '出库毛额（query_performance）' if res_name == 'query_performance' else f"指标 {iargs.get('metric_id')}"
            break
    consent_re = re.compile(r'(?:同意|可以|允许|改为|改用|换成|那就用|就用).{0,16}(?:毛额|出库金额|业绩|净额|替代指标)')
    has_consent = bool(current_input_text and consent_re.search(current_input_text))
    if first_incomplete_idx is not None and sub_res and not has_consent:
        sub_guard = {
            'compare_allowed': False, 'forbid_growth_rate': True, 'forbid_extra_diff': True,
            'period_equivalent': True,
            'reasons': ['订单金额本币覆盖不完整，未经用户同意改用替代指标'],
            'reason_text': f'订单金额本币覆盖不完整，未经用户同意改用{sub_res}替代得出的比较结论不可作为订单金额答案',
            'allowed_growth_rates': [], 'allowed_diffs': [], 'metric': 'order_amount',
            'metric_substitution_block': True, 'instruction': COMPARISON_GUARD_INSTRUCTION,
        }
        guard = merge_guard(guard, sub_guard)

    msg_rows = db.execute(
        "SELECT content FROM conversation_messages WHERE conversation_id=%s AND role='user' ORDER BY created_at",
        (conversation_id,)).fetchall() if conversation_id else []
    user_texts = [r[0] for r in msg_rows if r and r[0]]
    if current_input_text:
        user_texts.append(current_input_text)
    today = date.today()
    future_q = is_future_business_question(current_input_text or '', today) or any(
        is_future_business_question(t, today) for t in user_texts[-1:])
    return biz_count > 0, guard, future_q
