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
    '同样属于企业数据问题：必须先调用 business_query 实查（已知指标与期间参数明确时直接查 ask_metric/query_performance，不必先读 tools 目录；不确定资源或参数时再读 scope=crm、resource=tools），'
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
    '只有用户在当前轮明确肯定并点名替代指标（如“同意改用出库毛额”）才视为同意替换；“不同意”“不可以用”“可以告诉我为什么不能用……吗”等否定、疑问或反问一律视为未授权，禁止借正则模糊匹配放行。'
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
    '尚未收到权限拒绝时可用 list_views 确认可见范围；一旦任何工具返回权限不足或访问被拒绝，立即停止该来源一切调用（含 query_view），随后明确回复“当前账号无权限/未开放取样数据查询（权限不足）”，'
    '不要用表单把取样改问来样或寄样，不要输出任何取样单数。'
    '部门默认范围：用户点名“销售一部”等部门问业绩/毛额时，默认包含其下级部门（如江苏区、浙江区）按部门卷折口径统计并注明“含下级部门”，'
    '直接查询并给出数值，不要为了确认下级部门是否计入而弹表单打断。'
)

RETRY_AND_REUSE_RULE = (
    '工具返回“禁止无意义重复查询”或“达到上限”时，严禁再用完全相同的参数重复调用同一资源，'
    '必须先按错误码提示修正起止日期、粒度或筛选范围后再查，或基于已有依据作答；确定性参数/期间错误只改 limit、offset 也属于无效重试。'
    '工具结果带 result_reused=true 表示本次参数与同一会话前序查询完全一致、直接复用了已有数据版本快照（不是未查询）；'
    '引用该数据照常写来源与口径，无需为同一问题反复重查；但只要用户改变期间、部门、人员、客户或指标范围，必须重新发起查询，不得拿旧参数结果顶替。'
    '需要同时比较同比和环比且指标支持时优先一次传 compare="both" 取两组基期，不要拆成多次单期查询手工相减。'
    '再次读取同一 CRM Wiki 专题（read_topic）时传上次返回的 version 作为 known_version：返回 unchanged=true 就直接复用上下文已读正文，'
    '返回 unchanged=false 则使用本次最新 content（版本已变化）；coverage.status 为 partial 或 unknown 时结果带 result_cache_skipped 不会被当完整结果缓存复用。'
)

PERMISSION_DENIED_RULE = (
    '权限拒绝终止规则：business_query 返回权限不足、无权限、访问被拒绝、ACCESS_DENIED、ACCESS_CHANGED、HTTP 401/403 或 PERMISSION_DENIED 时，'
    '立即停止对被拒来源的一切查询；严禁在同一轮内换用其他资源（如改查 query_view、list_views、describe_view、ask_metric、query_table、tools）、'
    '更换部门/人员/客户筛选或调整参数绕过权限限制。直接向用户说明当前账号无法查看该来源或事项，只作答其他已合法核实的部分。'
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
    r'^(?:请)?(?:确认|是的?|对|好的?|可以|行|就按(?:这个|前述|上面)?|同意|按你(?:说的|建议)?)(?:[。.\s!！]*)$')

_PURE_CONSENT_RE = re.compile(
    r'^(?:请)?(?:确认|是的?|对|好的?|可以|行|同意|就按(?:这个|前述|上面)?)(?:[。.\s!！]*)$')

_NO_COMPARE_PHRASE_RE = re.compile(
    r'(?:不用比(?:了|较)?|不要比(?:了|较)?|别比(?:了)?|不比了|不需要比较|无需比较|取消比较|取消对比|不用对比|不要对比|不比了|先不比较|先不比)')

_NEG_BEFORE_RE = re.compile(
    r'(?:不要|不得|别|不用|无需|不必|不想|禁止|严禁|排除|剔除|不予|不跟|不和|不与|不比)')

_NEG_AFTER_RE = re.compile(
    r'^\s*(?:的)?\s*(?:全月|整月)?\s*(?:不用|不要|别|不)(?:再)?[^，,。；;]{0,3}(?:比|比较|对比)')

_SWITCH_WORDS_RE = re.compile(r'(?:改和|改跟|改按|改成|改为|换和|换成|换成和|而是|而是和)')

_CMP_CONTEXT_RE = re.compile(r'比|比较|对比|基期|基准|环比|同比')

_CLAUSE_SPLIT_RE = re.compile(r'[^，,。；;！!？?\n]+')


def _span_overlaps(a1: int, a2: int, b1: int, b2: int) -> bool:
    return a1 < b2 and b1 < a2


def _user_base_window_spans(text: str, today: date) -> list[tuple[date, date, str, int, int]]:
    """Position-ordered windows: (b1, b2, kind, start_pos, end_pos)."""
    import calendar
    if not isinstance(text, str) or not text:
        return []
    raw: list[tuple[date, date, str, int, int]] = []

    def push(b1, b2, kind, s0, e0):
        try:
            if b1 <= b2:
                raw.append((b1, b2, kind, s0, e0))
        except TypeError:
            return

    iso_sep = r'(?:\s*(?:至|到|~|～|—|–)\s*|\s+-\s+)'
    iso_rx = re.compile(
        r'(?<![\d-])(20\d{2})[-/](\d{1,2})[-/](\d{1,2})' + iso_sep +
        r'(?:((?:20\d{2}))[-/](\d{1,2})[-/](\d{1,2}))')
    for m in iso_rx.finditer(text):
        try:
            push(date(int(m.group(1)), int(m.group(2)), int(m.group(3))),
                 date(int(m.group(4)), int(m.group(5)), int(m.group(6))), 'exact_range', m.start(), m.end())
        except ValueError:
            pass
    iso_hy_rx = re.compile(
        r'(?<![\d-])(20\d{2}-\d{1,2}-\d{1,2})\s*(?:-|—|–|~|～)\s*(20\d{2}-\d{1,2}-\d{1,2})(?![\d-])')
    for m in iso_hy_rx.finditer(text):
        try:
            push(date.fromisoformat(m.group(1)), date.fromisoformat(m.group(2)), 'exact_range', m.start(), m.end())
        except ValueError:
            pass
    cn_rx = re.compile(
        r'(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?\s*'
        r'(?:至|到|~|～|—|–|-)\s*(?:(20\d{2})\s*年\s*)?(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*日?')
    range_spans = [(r[3], r[4]) for r in raw]
    for m in cn_rx.finditer(text):
        y1, m1, d1 = int(m.group(1)), int(m.group(2)), int(m.group(3))
        y2 = int(m.group(4)) if m.group(4) else y1
        m2 = int(m.group(5)) if m.group(5) else m1
        d2 = int(m.group(6))
        try:
            push(date(y1, m1, d1), date(y2, m2, d2), 'exact_range', m.start(), m.end())
        except ValueError:
            pass
    rel_cn_rx = re.compile(
        r'(?<!\d)(今年|去年|上年|上一年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?\s*'
        r'(?:至|到|~|～|—|–)\s*(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*日?')
    for m in rel_cn_rx.finditer(text):
        rel = m.group(1)
        y1 = today.year - 1 if rel in ('去年', '上年', '上一年') else today.year
        m1, d1 = int(m.group(2)), int(m.group(3))
        m2 = int(m.group(4)) if m.group(4) else m1
        d2 = int(m.group(5))
        y2 = y1 if m2 >= m1 else y1 + 1
        try:
            push(date(y1, m1, d1), date(y2, m2, d2), 'exact_range', m.start(), m.end())
        except ValueError:
            pass
    range_spans = [(r[3], r[4]) for r in raw if r[2] == 'exact_range']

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
        if any(_span_overlaps(s0, e0, rs, re_) for rs, re_ in range_spans):
            continue
        if re.match(r'\s*\d{1,2}\s*[日号]', text[e0:e0 + 10]):
            # Specific day (e.g. 今年1月1日 or 去年12月1日) is not a month window
            continue
        b1 = date(y, m, 1)
        b2 = date(y, m, calendar.monthrange(y, m)[1])
        local_after = text[e0:e0 + 10]
        local_before = text[max(0, s0 - 4):s0]
        full_wording = bool(re.match(r'\s*(?:的)?\s*(?:全月|整月|整个月)', local_after)
                            or re.search(r'(?:全月|整月)\s*$', local_before))
        push(b1, b2, 'full_month' if full_wording else 'named_month_only', s0, e0)

    # Sort by text position; prefer exact_range/full_month over named_month_only for same window
    prio = {'exact_range': 0, 'full_month': 1, 'named_month_only': 2}
    raw.sort(key=lambda r: (r[3], prio.get(r[2], 9), r[0]))
    dedup: list[tuple[date, date, str, int, int]] = []
    seen = set()
    for r in raw:
        k = (r[0], r[1])
        if k in seen:
            continue
        seen.add(k)
        dedup.append(r)
    dedup.sort(key=lambda r: r[3])
    return dedup


def _is_window_negated(text: str, s0: int, e0: int) -> bool:
    before = text[max(0, s0 - 18):s0]
    # Cut at last punctuation boundary or switch word so prior clause negation does not leak
    m_bound = None
    for m in re.finditer(r'[，,。；;！!？?\n]|' + _SWITCH_WORDS_RE.pattern, before):
        m_bound = m.end()
    seg_before = before[m_bound:] if m_bound is not None else before
    if _NEG_BEFORE_RE.search(seg_before):
        return True
    after = text[e0:e0 + 16]
    if _NEG_AFTER_RE.search(after):
        return True
    return False


_QUESTION_CLAUSE_RE = re.compile(r'(?:吗|是不是|是否|能否|可不可以|要不要|[？?])')


def _is_window_question(text: str, s0: int, e0: int) -> bool:
    # Locate clause containing window: cut on commas/sentences/newlines
    left = max(text.rfind(p, 0, s0) for p in ('，', ',', '。', '；', ';', '\n')) + 1
    rights = [p for p in (text.find(c, e0) for c in ('，', ',', '。', '；', ';', '\n')) if p != -1]
    right = min(rights) if rights else len(text)
    clause = text[left:right]
    return bool(_QUESTION_CLAUSE_RE.search(clause))


def _has_cmp_context(text: str, s0: int, e0: int) -> bool:
    before = text[max(0, s0 - 8):s0]
    after = text[e0:e0 + 8]
    return bool(_CMP_CONTEXT_RE.search(before) or _CMP_CONTEXT_RE.search(after))


def _user_base_windows(text: str, today: date) -> list[tuple[date, date, str]]:
    return [(r[0], r[1], r[2]) for r in _user_base_window_spans(text, today)]


def classify_user_base_intent(text: str, today: date) -> dict:
    """Classify current user text regarding base period: affirmative windows, negated windows, no_compare."""
    today = today or date.today()
    if not isinstance(text, str):
        text = ''
    affirmative = []
    negated = []
    for b1, b2, kind, s0, e0 in _user_base_window_spans(text, today):
        entry = (b1, b2, kind)
        if _is_window_negated(text, s0, e0):
            negated.append(entry)
        elif _is_window_question(text, s0, e0):
            # Interrogative mentions are not confirmed base choices
            continue
        else:
            cmp_ctx = _has_cmp_context(text, s0, e0)
            affirmative.append((b1, b2, kind, cmp_ctx))

    no_cmp = False
    if _NO_COMPARE_PHRASE_RE.search(text):
        # Explicit no-compare phrase wins unless user explicitly switched to a new comparison base
        has_aff_cmp = any(x[3] for x in affirmative)
        no_cmp = not (has_aff_cmp and bool(_SWITCH_WORDS_RE.search(text)))
    # Last explicit comparison-bound affirmative window (or last affirmative window if switch/negation present)
    last_aff = None
    for b1, b2, kind, cmp_ctx in affirmative:
        if cmp_ctx:
            last_aff = (b1, b2, kind)
    if last_aff is None and affirmative and _SWITCH_WORDS_RE.search(text):
        switch_aff = []
        for b1, b2, kind, s0, e0 in _user_base_window_spans(text, today):
            if not _is_window_negated(text, s0, e0) and _SWITCH_WORDS_RE.search(text[max(0, s0 - 8):s0]):
                switch_aff.append((b1, b2, kind))
        if switch_aff:
            last_aff = switch_aff[-1]
    has_switch_or_neg = bool(negated or _SWITCH_WORDS_RE.search(text))
    return {
        'affirmative': affirmative,
        'negated': negated,
        'no_compare': no_cmp,
        'last_explicit_base': last_aff,
        'enforce_last_explicit': bool(last_aff and has_switch_or_neg),
    }


def _base_matches_user_window(b1: date, b2: date, windows_aff, unequal: bool) -> bool:
    for wb1, wb2, kind, *_ in windows_aff:
        if wb1 != b1 or wb2 != b2:
            continue
        if kind in ('full_month', 'exact_range'):
            return True
        if kind == 'named_month_only' and not unequal:
            return True
    return False


def _base_hits_negated(b1: date, b2: date, negated) -> bool:
    for nb1, nb2, kind in negated:
        if b1 == nb1 and b2 == nb2:
            return True
        if kind == 'full_month' and nb1 <= b1 and b2 <= nb2:
            return True
    return False


def verify_user_base(args: dict, user_texts: Iterable[str], today: date | None = None,
                     current_text: str | None = None) -> tuple[bool, dict, str]:
    """W35: bind custom base period to the CURRENT user request.

    Rules (A01/A02):
    - Negated base windows are rejected even if also mentioned; corrections use last explicit affirmative base.
    - Explicit no-compare mode blocks carrying compare/compare_granularity/compare_base_*/user_requested_base.
    - Only server-compatible custom combination allowed: compare='prev' + compare_granularity='custom'
      + compare_base_from + compare_base_to + user_requested_base in ('', 'yes').
    """
    args = dict(args or {})
    today = today or date.today()
    guidance = ("正确用法：自定义基期仅支持 compare='prev' 配 compare_granularity='custom'，并传 compare_base_from 与 compare_base_to"
                "（同比 compare='yoy' 时 compare_granularity 必须留空；compare='both' 不支持 custom）；"
                "user_requested_base 仅可传 'yes' 或留空（不支持 true/1 等值），且仅在用户当前请求明确要求该基期时传入；"
                "若用户已表示不比，请去掉 compare、compare_granularity、compare_base_from、compare_base_to、user_requested_base 全部比较参数。")

    def fail(message: str) -> tuple[bool, dict, str]:
        cleaned = dict(args)
        cleaned.pop('user_requested_base', None)
        return False, cleaned, message

    cmp_mode = str(args.get('compare') or '').strip().lower()
    gran = str(args.get('compare_granularity') or '').strip().upper()
    raw_urb = args.get('user_requested_base')
    urb_str = str(raw_urb).strip().lower() if raw_urb is not None else ''
    b1_raw, b2_raw = args.get('compare_base_from'), args.get('compare_base_to')
    has_base_param = bool(b1_raw or b2_raw or gran == 'CUSTOM' or (raw_urb is not None and str(raw_urb).strip() != ''))

    if cmp_mode == 'custom':
        return fail('W35：compare 参数不支持 custom；' + guidance)

    # Resolve current user turn text and short pure-confirmation inheritance
    hist = [t.strip() for t in (user_texts or []) if isinstance(t, str) and t.strip()]
    if current_text is not None and str(current_text).strip():
        cur = str(current_text).strip()
        prior = hist[:-1] if (hist and hist[-1].strip() == cur) else list(hist)
    else:
        cur = hist[-1] if hist else ''
        prior = hist[:-1] if hist else []

    intent = classify_user_base_intent(cur, today)
    source_text = cur
    if cur and len(cur) <= 20 and _CONFIRM_ONLY_RE.match(cur) and prior and not intent['no_compare']:
        prior_intent = classify_user_base_intent(prior[-1], today)
        if not prior_intent['no_compare']:
            intent = prior_intent
            source_text = prior[-1]

    # A02: explicit no-compare mode -> forbid comparison parameters even non-custom
    has_any_compare_param = bool(cmp_mode or gran or b1_raw or b2_raw or (raw_urb is not None and str(raw_urb).strip() != ''))
    if intent['no_compare'] and has_any_compare_param:
        return fail('W35：用户当前请求明确表示不需要比较，禁止携带 compare、compare_granularity、compare_base_from/to 或 user_requested_base 参数；'
                    + guidance)

    if not has_base_param:
        # Non-custom granularity with base params / user_requested_base consistency
        if gran and gran != 'CUSTOM' and (b1_raw or b2_raw or urb_str):
            return fail('W35：非 custom 粒度不得携带 compare_base_from/compare_base_to 或 user_requested_base；' + guidance)
        if raw_urb is not None and str(raw_urb).strip() != '' and urb_str != 'yes':
            return fail(f'W35：user_requested_base 仅可传 yes 或留空，当前值={raw_urb!r}；' + guidance)
        return True, args, ''

    b1, b2 = _base_dates_from_args(args)
    if not cmp_mode or cmp_mode != 'prev' or gran != 'CUSTOM' or b1 is None or b2 is None or b1 > b2:
        return fail(
            'W35：自定义比较基期参数组合与服务端契约不兼容（仅允许 compare=prev、compare_granularity=custom、'
            'compare_base_from 与 compare_base_to 齐全且起止合法；compare=yoy/both/空 配 custom 均被禁止）；' + guidance)

    if urb_str not in ('', 'yes'):
        return fail(f'W35：user_requested_base 仅可传 yes 或留空，当前值={raw_urb!r}；' + guidance)

    if intent['negated'] and _base_hits_negated(b1, b2, intent['negated']):
        return fail(
            f'W35：用户已明确否定/排除基期 {b1.isoformat()}~{b2.isoformat()}，禁止使用该被否定期间作为比较基期；'
            f'请以用户最后明确指定的基期为准（当前最后明确基期={intent["last_explicit_base"][:2] if intent["last_explicit_base"] else "无"}）。已阻止本次执行；'
            + guidance)

    p1_raw, p2_raw = args.get('date_from') or args.get('period_from'), args.get('date_to') or args.get('period_to')
    try:
        p1, p2 = date.fromisoformat(str(p1_raw)), date.fromisoformat(str(p2_raw))
        cur_days = (p2 - p1).days + 1
    except (ValueError, TypeError):
        cur_days = None
    base_days = (b2 - b1).days + 1
    unequal = cur_days is not None and cur_days != base_days

    windows_aff = [(x[0], x[1], x[2], x[3]) for x in intent['affirmative']]
    if intent['enforce_last_explicit'] and intent['last_explicit_base'] is not None:
        lb1, lb2 = intent['last_explicit_base'][:2]
        if (b1, b2) != (lb1, lb2):
            return fail(
                f'W35：用户当前已改口/切换比较基期，最后明确指定的基期为 {lb1.isoformat()}~{lb2.isoformat()}，'
                f'本次传入 {b1.isoformat()}~{b2.isoformat()} 不是最终指定基期，已拒绝。' + guidance)

    if not _base_matches_user_window(b1, b2, windows_aff, unequal):
        return fail(
            f'W35：未在用户当前请求中核实到明确指定比较基期 {b1.isoformat()}~{b2.isoformat()}'
            '（要求完整年月匹配，全月须为当月1日至月末最后一天，指定起止日须完全一致；不等长比较需用户明确说全月/整月或明确起止日期，'
            '禁止套用旧轮残留基期、被否定基期、错误年份、错误月末日或任意等长错窗）。已阻止本次执行，请向用户澄清基期或改用明确的同期比较粒度；'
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

# F03: Chinese numerals + Arabic numerals for money / quantity / rank / rate claims
_CN_NUM_BODY = r'[零〇一二两三四五六七八九十百千万亿]+'
_CN_NUM_DEC = rf'{_CN_NUM_BODY}(?:点[零〇一二两三四五六七八九]+)?'
_AR_NUM = r'\d[\d,]*(?:\.\d+)?'
_ANY_NUM = rf'(?:{_AR_NUM}|{_CN_NUM_DEC})'

_FUTURE_MONEY_CLAIM = re.compile(
    rf'[-+＋－负]?\s*{_ANY_NUM}\s*(?:亿元|万元|万亿元|万|亿|元|块钱|块)(?![\d零〇一二两三四五六七八九十百千万亿年月日个/])')
_FUTURE_QTY_CLAIM = re.compile(
    rf'(?<![统同唯])[-+＋－负]?\s*{_ANY_NUM}\s*(?:单|笔|张|件|吨|千克|公斤|kg|KG|箱|桶|套|台)(?!\d)')
_FUTURE_RANK_CLAIM = re.compile(
    r'排名第|位列第|位居第|排在第|排第\s*(?:\d+|[零〇一二两三四五六七八九十百]+)|'
    r'第\s*[零〇一二两三四五六七八九十百\d]+\s*名|名次为\s*(?:\d+|[零〇一二两三四五六七八九十百]+)|[Tt][Oo][Pp]\s*\d+')
_FUTURE_RATE_CLAIM = re.compile(
    rf'(?:增长|下降|上涨|下跌|减少|增加|同比|环比|涨幅|跌幅|增长率)[^。！？\n]{{0,12}}?'
    rf'(?:[+＋\-－]?\d+(?:\.\d+)?\s*%|[+＋\-－]?{_CN_NUM_DEC}\s*(?:%|个百分点)|百分之\s*{_CN_NUM_DEC})')

# Sentence-scope exemptions govern the whole reasoning chain (assumptions, simulations, user-supplied figures)
_SENTENCE_EXEMPT_RE = re.compile(
    r'假设|假如|如果|若(?:是|按|以|为)?|按假设|情景测算|敏感性|示例|举例|试算|'
    r'你提供|您提供|你提到|您提到|你给出|您给出|你给的|您给的|用户提供|给定数字|给定金额')
# Local target/plan exemptions apply ONLY to their own target clause/sub-clause, never to sibling actual-value clauses
_TARGET_MARKER_RE = re.compile(r'(?:目标|计划(?:数|为|值|销量|销售额)?|预算|考核)')
_LOCAL_EXEMPT_RE = _TARGET_MARKER_RE

_FUTURE_EXEMPT_CONTEXT = re.compile(
    _SENTENCE_EXEMPT_RE.pattern + '|' + _TARGET_MARKER_RE.pattern)

# Currency symbols carry the unit even when the amount has no suffix.
_CURRENCY_AMOUNT = re.compile(
    r'(?:[￥¥]|人民币|RMB|CNY)\s*[:：]?\s*[-+＋－负]?\s*[\d零〇一二两三四五六七八九十百千万亿]', re.I)
_COMPLETION_RATE = re.compile(
    r'(?:完成度|完成率|达成率|达成度|占比)\s*(?:为|是|[:：])?\s*[-+＋－]?\d+(?:\.\d+)?\s*[%％]')
_GROUPED_AMOUNT = re.compile(r'\d{1,3}(?:,\d{3})+(?:\.\d+)?')
_FUTURE_CLAIM_PATTERNS = (_GROUPED_AMOUNT, _CURRENCY_AMOUNT, _COMPLETION_RATE, _FUTURE_MONEY_CLAIM, _FUTURE_QTY_CLAIM, _FUTURE_RANK_CLAIM, _FUTURE_RATE_CLAIM)


def _split_fact_and_target(clause: str) -> tuple[str, str]:
    """Split one comma/semicolon clause into (non-target head, target statement tail)."""
    m = _TARGET_MARKER_RE.search(clause)
    if not m:
        return clause, ''
    return clause[:m.start()], clause[m.start():]


def _fragment_has_unverified_fact(frag: str, table_context: str = '') -> bool:
    s = (frag or '').strip().strip('|').strip()
    if not s:
        return False
    if _SENTENCE_EXEMPT_RE.search(s):
        return False
    if _NO_DATA_CLAIM.search(s) or _FUTURE_ZERO_CLAIM.search(s):
        return True
    if any(rx.search(s) for rx in _FUTURE_CLAIM_PATTERNS):
        return True
    if table_context:
        cells = [c.strip() for c in s.strip('|').split('|')]
        numeric_cells = [c for c in cells if re.fullmatch(rf'[-+＋－]?{_ANY_NUM}', c) and not re.fullmatch(r'20\d{2}', c)]
        if numeric_cells and any(k in table_context for k in ('销售', '净额', '金额', '业绩', '出库', '订单', '排名', '单', '量')):
            return True
    return False


def _process_future_prose_sentence(sentence: str, table_context: str = '') -> tuple[bool, str, int]:
    """Return (has_unverified_fact, cleaned_sentence, removed_fact_clause_count)."""
    if not isinstance(sentence, str) or not sentence.strip():
        return False, sentence if isinstance(sentence, str) else '', 0
    if _SENTENCE_EXEMPT_RE.search(sentence):
        return False, sentence, 0
    end_p = ''
    core = sentence
    if core[-1] in '。！？':
        end_p, core = core[-1], core[:-1]
    # Do not tear a grouped number into separate facts, leaving a numeric fragment.
    parts = re.split(r'([，；;]|(?<!\d),|,(?!\d{3}(?!\d)))', core)
    pairs = []
    for i in range(0, len(parts), 2):
        delim = parts[i + 1] if i + 1 < len(parts) else ''
        pairs.append((parts[i], delim))
    kept: list[tuple[str, str]] = []
    removed = 0
    found_fact = False
    for clause, delim in pairs:
        head, tail = _split_fact_and_target(clause)
        head_clean = re.sub(r'(?:但|但是|而|且|和|与|及)\s*$', '', head.strip())
        if head_clean and _fragment_has_unverified_fact(head, table_context):
            found_fact = True
            removed += 1
            tail_clean = tail.strip().lstrip('，,；; ')
            if tail_clean and re.search(r'[\d零〇一二两三四五六七八九十百千万亿]', tail_clean):
                kept.append((tail_clean, delim))
            # otherwise drop clause together with its comma
        else:
            if clause.strip():
                kept.append((clause, delim))
    if not kept:
        return found_fact, '', (1 if found_fact else 0)
    out = ''.join(txt + d for txt, d in kept)
    out = re.sub(r'^[，,；;\s]+', '', out)
    out = (re.sub(r'[，,；;]+$', '', out) + end_p) if end_p else re.sub(r'[，,；;]+$', '', out)
    return found_fact, out, (1 if removed > 0 else 0)


def is_unverified_future_claim_sentence(sentence: str) -> bool:
    found, _, _ = _process_future_prose_sentence(sentence)
    return found


def sanitize_unverified_future_prose(prose: str) -> tuple[str, int]:
    kept: list[str] = []
    removed = 0
    for para in prose.split('\n'):
        if para.lstrip().startswith('|'):
            # Markdown tables handled explicitly in apply_finish_guard
            kept.append(para)
            continue
        buf: list[str] = []
        for s in re.findall(r'[^。！？\n]+[。！？]?', para):
            _, cleaned, cnt = _process_future_prose_sentence(s)
            removed += cnt
            if cleaned.strip():
                buf.append(cleaned)
        kept.append(''.join(buf) if buf else '')
    result = '\n'.join(kept)
    result = re.sub(r'\n{3,}', '\n\n', result).strip()
    result = re.sub(r'\n{3,}', '\n\n', result).strip()
    return result, removed


def _row_has_unverified_future_fact(row: str, table_context: str) -> bool:
    if _SENTENCE_EXEMPT_RE.search(row):
        return False
    head, tail = _split_fact_and_target(row)
    if head.strip(' |') and _fragment_has_unverified_fact(head, table_context):
        return True
    if not head.strip(' |') and tail:
        # Pure target row -> keep; if target tail itself embeds a non-target fact claim check patterns excluding target label
        return False
    return False


def _filter_future_table_block(table_lines: list[str]) -> tuple[list[str], int]:
    """Remove fact-bearing rows; keep target/assumption rows. Returns (kept_lines, rows_removed_metric)."""
    if not table_lines:
        return [], 0
    joined = '\n'.join(table_lines)
    if _SENTENCE_EXEMPT_RE.search(joined):
        return list(table_lines), 0
    sep_lines = [ln for ln in table_lines if re.match(r'^\s*\|[\s:|-]+\|\s*$', ln)]
    non_sep = [ln for ln in table_lines if not re.match(r'^\s*\|[\s:|-]+\|\s*$', ln)]
    if not non_sep:
        return list(table_lines), 0
    header = non_sep[0]
    data_rows = non_sep[1:]
    kept_rows = [r for r in data_rows if not _row_has_unverified_future_fact(r, header + '\n' + joined)]
    removed_count = len(data_rows) - len(kept_rows)
    if removed_count == 0:
        return list(table_lines), 0
    if not kept_rows:
        # All data rows unverified -> drop entire table block (header + separators + rows)
        return [], len(table_lines)
    out = [header] + sep_lines[:1] + kept_rows
    return out, removed_count


def _table_has_future_claim(table_lines: list[str]) -> bool:
    _, n = _filter_future_table_block(table_lines)
    return n > 0


_VISUAL_COMPONENT_KINDS = ('Kpi', 'Hero', 'Rank', 'BeforeAfter', 'Waterfall', 'Bar', 'Line', 'Pie', 'Chart', 'Table', 'Card', 'Metric')
_VISUAL_ASSIGN_RE = re.compile(r'^\s*(\w+)\s*=\s*([A-Za-z_]\w*)\s*\(')


def _visual_line_has_unverified_fact(line: str) -> bool:
    if _SENTENCE_EXEMPT_RE.search(line):
        return False
    m = _VISUAL_ASSIGN_RE.match(line)
    label_m = re.search(r'"([^"]*)"', line)
    label = label_m.group(1) if label_m else ''
    if label and _TARGET_MARKER_RE.search(label):
        # Component explicitly labelled as target/plan/budget -> keep (its value is the target value)
        return False
    if m and m.group(2) in _VISUAL_COMPONENT_KINDS:
        if _NO_DATA_CLAIM.search(line) or _FUTURE_ZERO_CLAIM.search(line) or any(rx.search(line) for rx in _FUTURE_CLAIM_PATTERNS):
            return True
        # Visual numeric value args (e.g. Kpi("明天销售额", "123456", {change: 12.5})) without unit suffix
        if re.search(r'["\(\[,\s][-+]?\d[\d,]*(?:\.\d+)?', line) or re.search(_CN_NUM_BODY + r'\s*(?:万|亿|元|单|%)', line):
            return True
    return False


def _filter_future_visual_block(block: str) -> tuple[str | None, int]:
    """Drop unverified factual visual components while retaining target components and valid refs.

    Returns (new_block_or_None_if_fully_empty, removed_component_count).
    """
    parts = block.split('\n')
    inner_lines = parts[1:-1]
    kept_lines: list[str] = []
    drop_vars: set[str] = set()
    removed_components = 0
    for ln in inner_lines:
        m = _VISUAL_ASSIGN_RE.match(ln)
        if m and _visual_line_has_unverified_fact(ln):
            drop_vars.add(m.group(1))
            removed_components += 1
            continue
        kept_lines.append(ln)
    if not drop_vars and removed_components == 0:
        return block, 0
    # Prune references to dropped variables (e.g. root = Kpis([k1]) -> drop or filter list)
    changed = True
    while changed:
        changed = False
        for ln in list(kept_lines):
            vm = re.match(r'^(\s*)(\w+)(\s*=\s*Kpis\(\s*\[)([A-Za-z0-9_,\s]*)(\]\s*\).*)$', ln)
            if vm:
                refs = [x.strip() for x in vm.group(4).split(',') if x.strip()]
                live_refs = [r for r in refs if r not in drop_vars]
                if not live_refs:
                    kept_lines.remove(ln)
                    if vm.group(2) not in drop_vars:
                        drop_vars.add(vm.group(2))
                        changed = True
                    if removed_components == 0:
                        removed_components += 1
                elif len(live_refs) != len(refs):
                    kept_lines[kept_lines.index(ln)] = vm.group(1) + vm.group(2) + vm.group(3) + ', '.join(live_refs) + vm.group(5)
                    changed = True
    non_empty = [ln for ln in kept_lines if ln.strip()]
    if not non_empty:
        return None, max(1, removed_components)
    new_block = parts[0] + '\n' + '\n'.join(kept_lines) + '\n' + parts[-1]
    return new_block, removed_components


_VISUAL_FENCE_RE = re.compile(r'```visual[^\n]*\n.*?```', re.S)


def apply_finish_guard(text: str, *, business_queried: bool, guard: dict | None,
                       future_question: bool = False) -> tuple[str, dict]:
    """Deterministic final guard run at answer persistence; returns (text, audit_report).

    Handles every visual fence and interleaved prose segment (including Markdown tables).
    Returns original text byte-for-byte when no rule fires.
    """
    report = {'future_assertion_removed': 0, 'visual_items_removed': 0, 'prose_clauses_removed': 0,
              'table_cells_removed': 0, 'guard_note_added': False,
              'future_visual_blocks_removed': 0, 'future_table_rows_removed': 0,
              'future_visual_items_removed': 0}
    if not isinstance(text, str) or not text:
        return text, report
    if not guard and (business_queried or not future_question):
        return text, report

    pieces = _VISUAL_FENCE_RE.split(text)
    fences = _VISUAL_FENCE_RE.findall(text)
    future_removed = n_clauses = n_cells = n_vis = future_vis_blocks = future_tbl_rows = future_vis_items = 0
    new_pieces: list[str] = []
    for seg in pieces:
        if not business_queried and future_question and seg.strip():
            # F02/F03: row-level table guard, clause-level prose guard (keeps explicit target sub-clauses)
            lines = seg.split('\n')
            out_lines: list[str] = []
            i = 0
            while i < len(lines):
                if lines[i].lstrip().startswith('|'):
                    j = i
                    block = []
                    while j < len(lines) and lines[j].lstrip().startswith('|'):
                        block.append(lines[j])
                        j += 1
                    kept_tbl, tbl_removed = _filter_future_table_block(block)
                    if tbl_removed:
                        future_tbl_rows += tbl_removed
                        out_lines.extend(kept_tbl)
                    else:
                        out_lines.extend(block)
                    i = j
                    continue
                out_lines.append(lines[i])
                i += 1
            seg = '\n'.join(out_lines)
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
        if not business_queried and future_question:
            # F02/F03: per-component protection; retain target/assumption cards and prune dangling refs
            new_block, removed_items = _filter_future_visual_block(block)
            if removed_items:
                future_vis_items += removed_items
            if new_block is None:
                future_vis_blocks += 1
                new_fences.append('')
                continue
            block = new_block
        if guard and guard.get('forbid_growth_rate'):
            lines = block.split('\n')
            cleaned_inner, removed_items = sanitize_visual_lines('\n'.join(lines[1:-1]), guard)
            n_vis += len(removed_items)
            block = lines[0] + '\n' + cleaned_inner + '\n' + lines[-1]
        new_fences.append(block)

    report['future_assertion_removed'] = future_removed
    report['future_visual_blocks_removed'] = future_vis_blocks
    report['future_table_rows_removed'] = future_tbl_rows
    report['prose_clauses_removed'] = n_clauses
    report['table_cells_removed'] = n_cells
    report['visual_items_removed'] = n_vis
    report['future_visual_items_removed'] = future_vis_items

    if future_question and not business_queried and (new_pieces or fences):
        notice = '本次未完成业务系统实查，无法核实上述未来期间实际业务数据；未实查前不输出具体金额、单数、排名及事实性 KPI/图表，需先查询 CRM 实查后才能确认。'
        # Also allow hypothesis/target explanations to remain after the notice
        first_nonempty = next((i for i, p in enumerate(new_pieces) if p.strip()), None)
        if first_nonempty is not None:
            if '未完成业务系统实查' not in new_pieces[first_nonempty]:
                new_pieces[first_nonempty] = notice + ('\n\n' + new_pieces[first_nonempty].strip() + '\n\n')
        elif future_removed or future_vis_blocks or future_tbl_rows or future_vis_items:
            new_pieces = [notice + '\n\n'] + new_pieces

    if guard and guard.get('forbid_growth_rate'):
        reason_text = guard.get('reason_text') or '服务端比较许可未放开'
        plain_prose = '\n'.join(new_pieces)
        already_reason = any(k in plain_prose for k in ('不可比', '不支持直接比较', '不能直接比较', '比较许可', 'compare_allowed', '未经用户同意'))
        if (n_clauses or n_cells or n_vis) or not already_reason:
            if guard.get('metric_substitution_block'):
                note = '口径说明：指定指标（订单金额）本币覆盖不完整，未经用户同意改用其他指标得出的跨期比较结论与趋势卡片不予输出（须当前轮明确授权；替代指标如需参考只能单列说明）。'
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


# ---------------------------------------------------------------------------
# A03/A04: metric substitution explicit consent state machine
# Bound to (origin_metric, target_metric, current user turn). Negation/question/rhetorical never consent.
# ---------------------------------------------------------------------------

SUB_METRIC_SPECS: dict[str, dict] = {
    'gross': {
        'label': '出库毛额（query_performance）',
        'target_re': re.compile(r'出库毛额|出库金额|毛额|实销毛额|\bgross\b', re.I),
    },
    'sales_net': {
        'label': '销售净额（sales_net）',
        'target_re': re.compile(r'销售净额|净销售额|净额|sales_net', re.I),
    },
    'product_sales': {
        'label': '产品销售额（product_sales）',
        'target_re': re.compile(r'产品销售额|产品销售|品名销售额|product_sales', re.I),
    },
    'person_performance': {
        'label': '个人业绩（person_performance）',
        'target_re': re.compile(r'个人业绩|人员业绩|人均业绩|person_performance', re.I),
    },
}

_QUESTION_RE = re.compile(r'[?？]|吗|么|呢|为什么|为何|能否|能不能|可不可以|行不行|行吗|好吗|是否|是不是|难道|如何|怎么')
_DENIAL_RE = re.compile(
    r'不同意|不许可|不允许|不准|拒绝|不可以|不可|不能用|不可用|不得|别用|不要|不用|不想|不采用|不改为|不替换|不行|否决|'
    r'没说(?:过)?同意|没有同意|没同意|未同意|未经(?:同意|授权)|未授权|并不(?:同意|授权)')
_AFFIRM_VERB_RE = re.compile(
    r'(?:同意(?:改用|改为|采用|使用|换用|按|用)?|允许(?:改用|改为|采用|使用|按|用)|'
    r'可以(?:改用|采用|使用|按|用)|那就(?:改用|按|用)|这次就(?:用|按|改用)|还是(?:改用|换用|用|按)|改用|换成|就用)')

# F01: assistant proposal intent (excludes bare numeric statements like '昨天出库毛额为500元。')
_PROPOSAL_INTENT_RE = re.compile(
    r'是否(?:同意|可以|改用|换用|采用|使用|授权)|可否|能否|要不要|可不可以|能不能|'
    r'建议(?:改用|改为|采用|使用|换用|按)|提议|如果(?:您|你)?同意|如(?:您|你)?同意|'
    r'(?:改用|换用|采用|使用)[^。！？\n]{0,30}(?:吗|？|\?)|替代(?:指标|口径)')

# F01: bare correction/retraction clauses that act on the currently focused target even without naming it
_PURE_CORRECTION_RE = re.compile(r'^(?:不|不对|不行|不是|算了|等等|等一下|慢着|别|打住|当我没说|收回|撤回)[。.!\s]*$')
_RETRACT_PHRASE_RE = re.compile(
    r'不要这么做|不要这样做|别这么做|别这样做|先别这么|不这么做|先不这么|还是不换|先不换|不换了|别换了|先不换了|'
    r'撤回|撤销|取消|作废|收回(?:刚才)?(?:的)?(?:提议|授权|决定|确认)?|当我没说|反悔|不这么改了')
_BARE_DENIAL_RE = re.compile(r'^(?:不(?:同意|授权|采用|换|用)了?|不同意了|不授权了)[。.!\s]*$')
_BARE_AFFIRM_CLAUSE_RE = re.compile(r'^(?:同意|确认|好的?|可以|行|是的?)[。.!\s]*$')

_UC_LABELS = {'agree': '同意', 'reject': '拒绝', 'withdraw': '撤回', 'switch': '改口', 'unclear': '未明确', 'none': '未确认'}


def _eval_clause_for_substitution(clause: str, target_key: str) -> str:
    spec = SUB_METRIC_SPECS.get(target_key)
    if not spec or not spec['target_re'].search(clause):
        return 'none'
    if _QUESTION_RE.search(clause):
        return 'question'
    if _DENIAL_RE.search(clause):
        return 'denied'
    # Quoting an assertion about consent is not an instruction to switch.
    if re.search(r'(?:你|您|他|她|系统|助手|对方|别人|有人|我之前|我刚才).{0,6}(?:说|声称|表示|认为|告诉|提到|写道|转述)|[“「『"‘]', clause):
        return 'none'
    for m in _AFFIRM_VERB_RE.finditer(clause):
        prev_ch = clause[m.start() - 1] if m.start() > 0 else ''
        if prev_ch in ('不', '非', '别'):
            continue
        return 'granted'
    return 'none'


def _assistant_proposal_targets(assistant_proposal: str | None) -> tuple[list[str], str]:
    """Return (candidate target keys, reason_if_empty) for a genuine substitution proposal."""
    prop = (assistant_proposal or '').strip()
    if not prop:
        return [], '上一轮助手无提议消息'
    prop_keys = [k for k, sp in SUB_METRIC_SPECS.items() if sp['target_re'].search(prop)]
    if not prop_keys:
        return [], '上一轮助手消息未提及任何受控替代指标'
    if not _PROPOSAL_INTENT_RE.search(prop):
        return [], '上一轮助手消息只是指标数值陈述而非替代指标提议'
    return prop_keys, ''


def parse_metric_substitution_intent(current_text: str, origin_metric: str = 'order_amount',
                                     target_key: str | None = None,
                                     assistant_proposal: str | None = None,
                                     assistant_proposal_id: str | None = None) -> dict:
    """F01 single-pass cross-target state machine for metric-substitution consent.

    Parses once across all candidate targets so that clause-level retraction without a metric name
    ('不要这么做了', '不'), target switching ('改用净额') and denial of reported consent ('我没说同意')
    all resolve into one coherent per-target state. Pure '同意' binds ONLY to a genuine substitution
    proposal in the immediately preceding assistant message, never to a plain numeric statement.
    """
    origin_metric = origin_metric or 'order_amount'
    cur = (current_text or '').strip()
    records: dict[str, dict] = {
        k: {'granted': False, 'status': 'none', 'reason': '', 'matched_clause': '',
            'seq': -1, 'user_confirmation': 'none', 'ever_granted': False}
        for k in SUB_METRIC_SPECS
    }
    prop_keys, prop_empty_reason = _assistant_proposal_targets(assistant_proposal)
    effective_proposal_target = prop_keys[0] if len(prop_keys) == 1 else None
    scope = 'current_question'
    scope_label = '当前问题'
    bound_proposal_id: str | None = None
    active_target: str | None = None
    proposal_reason = f'当前轮未找到针对目标指标 {target_key} 的明确肯定授权'

    def _set_rec(k: str, status: str, seq: int, clause: str, reason: str, uc: str):
        r = records[k]
        r.update(status=status, granted=(status == 'granted'), seq=seq, matched_clause=clause[:120],
                 reason=reason, user_confirmation=uc)
        if status == 'granted':
            r['ever_granted'] = True

    if _PURE_CONSENT_RE.match(cur):
        if len(prop_keys) == 1 and target_key in prop_keys:
            _set_rec(target_key, 'granted', 1, prop_keys[0] and (assistant_proposal or '')[-80:],
                     f'当前轮纯确认语绑定上一轮助手明确提议的唯一替代指标 {target_key}', 'agree')
            scope = 'explicit_inherited_followup'
            scope_label = '当前问题及明确继承的紧邻追问（绑定提议消息）'
            bound_proposal_id = assistant_proposal_id
            active_target = target_key
        else:
            proposal_reason = '当前轮为纯确认语但' + (prop_empty_reason or '上一轮助手未明确提议唯一匹配的替代指标')
            if len(prop_keys) > 1:
                proposal_reason = '上一轮助手同时提议多个替代指标，纯确认语指代不明，须明确指定目标指标'
    else:
        clauses = [c.strip() for c in re.split(r'(?:[，,。；;！!\n]|但是|但)', cur) if c and c.strip()]
        seq = 0
        for cl in clauses:
            seq += 1
            core_cl = cl.strip()
            # 1. Pure correction token ('不', '算了', '等等') -> retract currently focused target
            if _PURE_CORRECTION_RE.match(core_cl):
                if active_target and active_target in records:
                    _set_rec(active_target, 'retracted', seq, cl, f'当前轮在目标 {active_target} 后撤回/反悔，未授权', 'withdraw')
                    proposal_reason = f'替代指标授权已被当前轮后续分句撤回（{active_target}）'
                continue
            # 2. Retraction phrases (may or may not name target)
            if _RETRACT_PHRASE_RE.search(core_cl):
                named = [k for k, sp in SUB_METRIC_SPECS.items() if sp['target_re'].search(core_cl)]
                affected = named or ([active_target] if active_target else [])
                for k in affected:
                    _set_rec(k, 'retracted', seq, cl, f'当前轮撤回对目标指标 {k} 的替代授权', 'withdraw')
                if affected:
                    proposal_reason = '当前轮已明确撤回替代指标授权'
                continue
            # 3. Denial without metric name ('不同意了', '未授权使用', '我没有同意') -> applies to focused target.
            # Question clauses ('为什么不能用毛额吗' / '这样可以吗') never trigger denial inheritance.
            named = [k for k, sp in SUB_METRIC_SPECS.items() if sp['target_re'].search(core_cl)]
            is_bare_deny = bool(_BARE_DENIAL_RE.match(core_cl))
            is_implicit_deny = bool(not named and _DENIAL_RE.search(core_cl) and not _QUESTION_RE.search(core_cl))
            if (is_bare_deny or is_implicit_deny) and active_target:
                _set_rec(active_target, 'denied', seq, cl, f'当前轮否定对目标指标 {active_target} 的替代授权', 'reject')
                proposal_reason = f'当前轮对目标指标 {active_target} 为否定，未授权'
                continue
            if named:
                # If clause has explicit denial/question, apply to named targets; affirm verbs apply to named target(s)
                for k in named:
                    st = _eval_clause_for_substitution(core_cl, k)
                    if st == 'none' and len(named) > 1:
                        # Clause mentions multiple targets without explicit verb (e.g. '毛额或净额') -> ambiguous question/none
                        if _QUESTION_RE.search(core_cl) or '或' in core_cl:
                            st = 'question'
                    if st != 'none':
                        uc = {'granted': 'agree', 'denied': 'reject', 'question': 'unclear'}[st]
                        lbl = {'granted': '明确肯定授权', 'denied': '否定', 'question': '疑问/反问'}[st]
                        _set_rec(k, st, seq, cl, f'当前轮对目标指标 {k} 为{lbl}，' + ('已授权' if st == 'granted' else '未授权'), uc)
                active_target = named[-1]
            elif _BARE_AFFIRM_CLAUSE_RE.match(core_cl):
                # Bare affirmative inside a multi-clause turn inherits current focused target (never old user turns)
                if active_target:
                    _set_rec(active_target, 'granted', seq, cl, f'当前轮在明确上下文中对聚焦目标指标 {active_target} 确认授权', 'agree')
                elif effective_proposal_target:
                    _set_rec(effective_proposal_target, 'granted', seq, cl, '当前轮确认语绑定上一轮明确提议的唯一替代指标', 'agree')
                    scope = 'explicit_inherited_followup'
                    bound_proposal_id = assistant_proposal_id
                    active_target = effective_proposal_target

        # Supersede earlier granted target(s) by the final granted target (改口 / target switch)
        granted_list = [k for k, r in records.items() if r['granted']]
        if len(granted_list) > 1:
            last_granted = max(granted_list, key=lambda k: records[k]['seq'])
            for k in granted_list:
                if k != last_granted:
                    _set_rec(k, 'superseded', records[k]['seq'],
                             records[k]['matched_clause'],
                             f'当前轮先提 {k} 后改口指定 {last_granted}，原目标授权失效', 'switch')
            active_target = last_granted
        elif len(granted_list) == 1:
            active_target = granted_list[0]

        # Mark status for a target that was previously granted/retracted then superseded by a later target grant
        final_granted = [k for k, r in records.items() if r['granted']]
        if len(final_granted) == 1:
            gk = final_granted[0]
            for k, r in records.items():
                if k != gk and r['ever_granted'] and r['status'] != 'granted' and r['seq'] < records[gk]['seq']:
                    if r['status'] == 'retracted':
                        r.update(status='superseded', user_confirmation='switch',
                                 reason=f'当前轮改口改用 {gk}，先前目标 {k} 授权已被取代')

    # Resolve proposal/pending fields for the requested target_key
    target_for_out = target_key if target_key in records else None
    rec = records.get(target_key, {}) if target_for_out else {}
    pending_status = 'not_pending'
    uc = rec.get('user_confirmation', 'none') if target_for_out else 'none'
    if target_for_out:
        st_out = rec['status']
        if st_out == 'granted':
            pending_status = 'confirmed'
        elif st_out == 'denied':
            pending_status = 'rejected'
        elif st_out in ('retracted', 'superseded'):
            pending_status = 'retracted'
        elif target_for_out in prop_keys and effective_proposal_target == target_for_out:
            pending_status = 'pending_confirmation'
        if not rec.get('reason'):
            rec['reason'] = proposal_reason

    base = {
        'granted': bool(rec.get('granted')) if target_for_out else False,
        'origin_metric': origin_metric,
        'target_metric': target_key,
        'proposal_target_metric': active_target if active_target else (effective_proposal_target if len(prop_keys) == 1 else None),
        'turn_ref': 'current_input_text',
        'status': rec.get('status', 'none') if target_for_out else 'none',
        'pending_status': pending_status,
        'proposal_message_id': bound_proposal_id if (bound_proposal_id or (target_for_out and target_for_out in prop_keys)) else None,
        'assistant_proposal_id_seen': assistant_proposal_id,
        'user_confirmation': uc,
        'user_confirmation_label': _UC_LABELS.get(uc, '未确认'),
        'scope': scope,
        'scope_label': scope_label,
        'reason': rec.get('reason', '目标替代指标未指定或不在受控替代指标集合内') if target_for_out else '目标替代指标未指定或不在受控替代指标集合内',
        'matched_clause': rec.get('matched_clause', '') if target_for_out else '',
        'all_targets': {k: {'granted': r['granted'], 'status': r['status'], 'user_confirmation': r['user_confirmation']}
                        for k, r in records.items()},
    }
    return base


def metric_substitution_consent(current_text: str, origin_metric: str = 'order_amount',
                                target_key: str | None = None,
                                assistant_proposal: str | None = None,
                                assistant_proposal_id: str | None = None) -> dict:
    """Explicit consent state for metric substitution (F01 state-machine wrapper, backward-compatible)."""
    return parse_metric_substitution_intent(
        current_text, origin_metric=origin_metric, target_key=target_key,
        assistant_proposal=assistant_proposal, assistant_proposal_id=assistant_proposal_id)


# Resources that are catalog exploration, wiki reading or product identity resolution, NOT business fact queries.
NON_FACT_RESOURCE_NAMES = (
    'tools', 'list_views', 'describe_view', 'list_scenes', 'list_tables', 'describe_table',
    'read_topic', 'resolve_product',
)


def guard_for_finish_from_events(db, run_id: str, conversation_id: str | None,
                                 current_input_text: str = '') -> tuple[bool, dict | None, bool]:
    """Collect (business_queried, merged_guard, future_question) for _finish using existing tables only.

    A05: business_queried counts only real business data queries (excludes read_topic, catalog discovery,
    and product identity resolution so wiki-only reads cannot bypass future-period guards).
    A03/A04: metric substitution consent evaluated via explicit state machine bound to current turn & target.
    """
    q_row = db.execute(
        'SELECT count(*) FROM ai_business_queries WHERE run_id=%s '
        "AND coalesce(parameters->>'resource', '') NOT IN ("
        + ','.join(['%s'] * len(NON_FACT_RESOURCE_NAMES)) + ')',
        (run_id, *NON_FACT_RESOURCE_NAMES)).fetchone()
    biz_count = int(q_row[0] or 0) if q_row else 0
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

    # W33 / A03-A04 metric substitution protection: order_amount incomplete -> later substitute metric without explicit consent
    first_incomplete_idx = None
    sub_res = None
    sub_key = None
    for idx, (res_name, iargs, d) in enumerate(ordered_calls):
        if first_incomplete_idx is None:
            if (res_name == 'ask_metric' and iargs.get('metric_id') == 'order_amount'
                    and isinstance(d, dict) and (d.get('local_amount_complete') is False
                                                 or (d.get('amount') is None and isinstance(d.get('coverage'), dict)))):
                first_incomplete_idx = idx
            continue
        if res_name == 'query_performance':
            sub_key = 'gross'
            sub_res = SUB_METRIC_SPECS['gross']['label']
            break
        if res_name == 'ask_metric' and iargs.get('metric_id') in ('sales_net', 'product_sales', 'person_performance'):
            sub_key = str(iargs.get('metric_id'))
            sub_res = SUB_METRIC_SPECS[sub_key]['label']
            break

    if first_incomplete_idx is not None and sub_res and sub_key:
        assistant_proposal = ''
        assistant_proposal_id = None
        if conversation_id:
            try:
                arow = db.execute(
                    "SELECT id, content FROM conversation_messages WHERE conversation_id=%s AND role='assistant' ORDER BY created_at DESC, _order DESC LIMIT 1",
                    (conversation_id,)).fetchone()
                if arow:
                    # Compatible with legacy 1-tuple stubs returning only content
                    assistant_proposal_id = str(arow[0]) if len(arow) > 1 and arow[0] is not None else None
                    raw_content = arow[1] if len(arow) > 1 else arow[0]
                    assistant_proposal = str(raw_content) if raw_content else ''
            except Exception:
                assistant_proposal = ''
        consent_state = metric_substitution_consent(
            current_input_text or '', origin_metric='order_amount', target_key=sub_key,
            assistant_proposal=assistant_proposal or None, assistant_proposal_id=assistant_proposal_id)
        if not consent_state['granted']:
            sub_guard = {
                'compare_allowed': False, 'forbid_growth_rate': True, 'forbid_extra_diff': True,
                'period_equivalent': True,
                'reasons': [f'订单金额本币覆盖不完整，未经用户同意改用{sub_res}替代（当前状态={consent_state["status"]}，须当前轮明确授权）'],
                'reason_text': f'订单金额本币覆盖不完整，未经用户同意改用{sub_res}替代得出的比较结论不可作为订单金额答案（须当前轮明确授权）',
                'allowed_growth_rates': [], 'allowed_diffs': [], 'metric': 'order_amount',
                'metric_substitution_block': True, 'metric_substitution_state': consent_state,
                'instruction': COMPARISON_GUARD_INSTRUCTION,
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
