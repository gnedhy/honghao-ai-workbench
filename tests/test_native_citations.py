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
