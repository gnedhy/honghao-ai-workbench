from api.native_sources import annotate, citations, public_search


def test_provider_offsets_are_unicode_codepoints_and_shared_sources_keep_their_number():
    text = '📈甲。乙。'
    attrs = [{'type':'url_citation','title':'公告','url':'https://example.org/v(1)','start_index':a,'end_index':b}
             for a,b in [(1,3),(3,5)]]
    response = {'output':[{'type':'message','content':[{'text':text,'annotations':attrs}]}]}
    links = citations(response)
    assert annotate(text, links) == '📈甲。 [[1]](https://example.org/v%281%29)乙。 [[1]](https://example.org/v%281%29)'
    assert annotate('另一份回答', links) == '另一份回答'


def test_native_search_keeps_internal_and_offline_queries_out_of_web_tool():
    assert public_search('请联网搜索官方发布日')
    assert not public_search('查采购台账，不要联网搜索')
    assert not public_search('请联网查 CRM 客户资料')
    assert not public_search('搜索官网并与我们的销售报价比较')

def test_workbench_public_question_and_link_tools():
    from api.native_sources import public_question, public_tools
    header = '当前工作台：原料价格管理 / 采购看板\n\n'
    question = '联网查一下 GLM 5.2 是什么时候发布的？'
    assert public_question(header + question) == question
    assert public_tools(public_question(header + question)) == ['deepseek_web_search']
    assert not public_search(header + '联网查询采购台账')
    assert not public_search('当前工作台：其它来源\n\n' + question)
    assert public_tools('阅读 https://api-docs.deepseek.com/zh-cn/guides/web_tools/') == ['deepseek_read_url']
    for url in ('http://127.0.0.1/a', 'https://corp.internal/a', 'https://example.org/a?token=sample'):
        assert not public_search(header + '联网查询并阅读 ' + url)

def test_current_public_news_in_chat_without_explicit_search_command():
    from api.native_sources import public_question, public_tools, search_input
    for q in ('今天有什么值得留意的AI行业新闻', '最近人工智能行业有哪些新进展？', '本周科技要闻', '今日有哪些国际新闻？'):
        assert public_tools(q) == ['deepseek_web_search']
        assert '北京时间日期' in search_input(q)
    q = public_question('当前工作台：产品成本计算 / 研发看板\n\n今天有什么值得留意的AI行业新闻')
    assert public_search(q)
    for q in ('把今天的AI新闻改写成通知', '今天有什么内部新闻', '今天的研发材料 X771 有什么AI新闻',
              '不联网，今天有什么AI新闻', '分析今天的采购台账', '128 + 64', '今天怎么样'):
        assert not public_search(q)
        assert search_input(q) == q

def test_web_progress_pairs_parallel_hosted_calls_without_exposing_urls():
    from api.native_sources import web_progress
    active = {}
    def event(index, phase, action):
        return web_progress({'type':'response.output_item.' + phase, 'output_index':index,
                             'item':{'type':'web_search_call', 'action':{'type':action}}}, active)
    assert event(0, 'added', 'search') == '正在联网搜索'
    assert event(1, 'added', 'search') is None
    assert event(2, 'added', 'open_page') == '正在阅读网页'
    assert event(0, 'done', 'search') is None
    assert event(2, 'done', 'open_page') == '正在联网搜索'
    assert event(1, 'done', 'search') == '联网步骤已结束'
    assert event(1, 'done', 'search') is None

def test_only_reference_pass_asks_for_evidence_rows():
    from api.native_sources import search_input
    q = '今天有什么值得留意的AI行业新闻'
    assert '后续回答取证' in search_input(q, evidence_only=True)
    assert '后续回答取证' not in search_input(q)

def test_direct_read_uses_successful_page_without_inventing_an_inline_citation():
    url = 'https://example.org/note'
    item = {'type':'web_search_call', 'status':'completed', 'kind':'read_link',
            'action':{'type':'open_page','page':{'url':url, 'title':'Note'}}}
    assert citations({'output':[dict(item,status='failed')]}) == []
    refs = citations({'output':[item, item]})
    assert refs == [{'url':url, 'title':'Note', 'excerpt':'', 'end':None}]
    assert annotate('Answer', refs) == 'Answer'


def test_quick_web_only_accepts_public_facts_and_displays_public_sources():
    from api.native_sources import display_sources, link_numbered_sources, quick_query
    prefix = '当前工作台：原料价格管理 / 采购看板\n\n'
    assert quick_query(prefix+'今天有什么值得留意的AI行业新闻').startswith('今天有什么值得留意的AI行业新闻')
    assert quick_query('联网查一下 GLM 5.2 是什么时候发布的？')
    for question in ('请交叉核验 GLM 5.2 的发布日期', '结合客户名单查今天的AI新闻','请不要联网查今天的AI新闻','结合附件分析','今天的AI新闻 X771'):
        assert quick_query(prefix+question) is None
    public={'url':'https://example.org/v(1)','title':'公告','date':'2026-12-07'}
    sources=display_sources([public,public,{'url':'javascript:alert(0)'},{'url':'http://127.0.0.1/admin'}])
    assert sources==[{**public,'site':'example.org'}]
    assert link_numbered_sources('甲【来源1】乙【来源8】',sources)=='甲[[1]](https://example.org/v%281%29)乙'


def test_news_dates_and_exact_release_versions():
    from api.native_sources import matching_news_rows, publication_date
    assert publication_date('2026-12-06T16:00:00+00:00') == '2026-12-07'
    assert publication_date('2026-12-06') == '2026-12-06'
    assert publication_date('unknown') == ''
    rows=[{'title':'GLM-5.2 发布'},{'title':'GLM-5.20 发布'}]
    assert matching_news_rows('GLM 5.2 什么时候发布？',rows) == rows[:1]

def test_public_stream_drains_waiting_fragments_without_crossing_items_or_events():
    from collections import deque
    from queue import Queue
    from api.codex_runtime import _Rpc
    rpc = object.__new__(_Rpc)
    rpc.pending, rpc.queue, rpc.coalesce_output = deque(), Queue(), True
    def fragment(item, text):
        return {'method':'item/agentMessage/delta','params':{'threadId':'t','turnId':'turn','itemId':item,'delta':text}}
    rpc.pending.append(fragment('first','甲'))
    end={'method':'turn/completed','params':{}}
    for value in (fragment('first','乙'),fragment('next','丙'),end):
        rpc.queue.put(value)
    assert rpc.next(0)==fragment('first','甲乙')
    assert rpc.next(0)==fragment('next','丙')
    assert rpc.next(0)==end
    rpc.queue.put(fragment('alone','即显'))
    assert rpc.next(0)==fragment('alone','即显')
