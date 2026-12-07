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
