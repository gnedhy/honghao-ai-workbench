import json
import time
from urllib.parse import parse_qs, urlsplit

import pytest

from api import public_images, web_tools

FIRST = '关于黄金与美元定价逻辑这里，有没有相关的新闻图片可以看看'
SECOND = '你可以去搜索一下相关的图片找到给我看看'
ARTICLE = 'https://example.com/gold'
IMAGE = 'https://upload.wikimedia.org/gold.jpg'
SOURCE = 'https://commons.wikimedia.org/wiki/File:Gold.jpg'


def test_public_image_wire_data_and_followup(monkeypatch):
    sent = []

    class Transport:
        sock = None

        def __init__(self, host, **kwargs):
            self.host = host

        def request(self, method, path, body=None, headers=None):
            sent.append((self.host, method, path, body, headers))
            if path == '/v1/tools/search':
                payload = {'results':[{'title':'黄金与美元','url':ARTICLE}]}
            elif path == '/v1/tools/fetch':
                payload = {'content':'![公开报道图片]('+IMAGE+')'}
            else:
                payload = {'query':{'pages':{'1':{'title':'File:Gold.jpg','imageinfo':[{
                    'thumburl':IMAGE,'descriptionurl':SOURCE,'mime':'image/jpeg',
                    'extmetadata':{'Artist':{'value':'A'},'LicenseShortName':{'value':'CC BY 4.0'}}}]}}}}
            self.body = json.dumps(payload).encode()

        def getresponse(self):
            self.status = 200
            return self

        def read1(self,size):
            data,self.body = self.body[:size],self.body[size:]
            return data

        def close(self):
            pass

    monkeypatch.setattr(web_tools.http.client,'HTTPSConnection',Transport)

    def search(tool, arg):
        field = 'url' if tool=='web_fetch' else 'query'
        ok, result, _ = web_tools.request(tool,web_tools.validate(tool,{field:arg}),'test-provider-key',time.monotonic()+5)
        assert ok
        return result if tool=='web_fetch' else result['results']

    text, first = public_images.lookup(FIRST+'，内部台账 CF042-PRIVATE，项目编号 PRIVATE77',[],[],search)
    assert '**报道原图**' in text and SOURCE in text and ARTICLE in text
    text, second = public_images.lookup(SECOND,first['public_image_topics'],first['image_articles'],search)
    assert '**相关配图**' in text and second['public_image_topics']==['黄金','美元']
    assert len(sent)==4 and json.loads(sent[0][3])['query']=='黄金 美元 新闻'
    assert json.loads(sent[1][3])=={'url':ARTICLE}
    for req in (sent[2],sent[3]):
        assert req[0]=='commons.wikimedia.org' and req[3] is None and 'Authorization' not in req[4]
        assert parse_qs(urlsplit(req[2]).query)['gsrsearch']==['gold bullion US dollar filetype:bitmap']
    assert 'PRIVATE' not in str(sent) and 'CF042' not in str(sent)


@pytest.mark.parametrize('question',['搜一下内部产品代号黄金的配图','你可以去搜索一下相关的图片找到给我看看'])
def test_no_public_topic_does_not_guess(question):
    text, receipt = public_images.lookup(question,[],[],lambda *a:pytest.fail('unexpected external request'))
    assert '公开主题' in text and not receipt['public_image_requests']


def test_empty_failure_and_missing_rights():
    for result,expected in ((None,'暂时未完成'),([],'未找到匹配图片')):
        text,_ = public_images.lookup(SECOND,['黄金'],[],lambda *args:result)
        assert expected in text
    text,_ = public_images.lookup(SECOND,['黄金'],[],lambda *a:[{'title':'Gold','source_url':SOURCE,'image_url':IMAGE}])
    assert '![' not in text and SOURCE in text
    assert public_images.image_card({'source_url':'https://example.com/fake','image_url':IMAGE}) is None


def test_specific_article_with_external_picture_keeps_original_link():
    calls=[]
    def search(tool,value):
        calls.append((tool,value))
        return {'content':'![公开照片](https://example.com/report.jpg)'} if tool=='web_fetch' else []
    text,_ = public_images.lookup('上面第二篇报道有原图吗？',['黄金'],[{'url':'https://example.com/one','title':'一'},{'url':ARTICLE,'title':'二'}],search)
    assert calls[0]==('web_fetch',ARTICLE) and '去原文看图' in text and '![' not in text


@pytest.mark.parametrize(('question','expected'),[
    ('搜一下熊猫的图片发给我','giant panda'),
    ('只要是熊猫的图片就可以了','giant panda'),
    ('只要是小熊猫的照片就行','red panda'),
])
def test_panda_requests_reach_image_search(question, expected):
    assert public_images.LOOKUP.search(question)
    calls = []
    text, receipt = public_images.lookup(question,[],[],lambda tool, value: calls.append((tool,value)))
    assert calls == [('web_image_search',expected)]
    assert '打开图库搜索' in text and expected.replace(' ','%20') in text
    assert not receipt['web'] and '![' not in text

@pytest.mark.parametrize('question',[
    '搜一下熊猫的图片发给我','只要是熊猫的图片就可以了','给我来张图','帮我找几张老虎的高清照片',
    '郁金香的照片','上面第二篇有原图吗？','哪篇报道里有照片可以看看','熊猫长什么样','想看看海豚长什么样',
])
def test_requests_for_images(question):
    assert public_images.explicitly_requests(question)

@pytest.mark.parametrize('question',[
    '不要联网搜图','帮我分析这张图片','画一张熊猫的图','请给我生成一张熊猫图片','不要再发照片',
    '提供本季度销售走势图','请放大刚才的图片','帮我裁剪这张照片','图片上传失败怎么办','改成表格',
    '样品数是 12、18、15、24，帮我看看趋势，画个图','给我做个柱状图','出一张对比图给我看看','帮我画图看看各部门占比','看看三个部门谁增长最快，各占多少，用图说清楚',
])
def test_operations_that_must_not_trigger_public_images(question):
    assert not public_images.explicitly_requests(question)
    assert not public_images.contextual_request(question)

@pytest.mark.parametrize(('question','query','page'),[
    ('再来几张','giant panda',2),('换一张','giant panda',2),('还有吗？','giant panda',2),
    ('换成海豚','dolphin',1),('给我一张老虎的照片','tiger',1),('郁金香的照片','tulip',1),
    ('发我一张吗','giant panda',1),
])
def test_image_continuation_and_replacement(question,query,page):
    assert public_images.contextual_request(question) or public_images.explicitly_requests(question)
    calls = []
    _, receipt = public_images.lookup(question,['大熊猫'],[],lambda tool,value,**kw: calls.append((value,kw.get('page',1))),1)
    assert calls == [(query,page)]
    assert receipt['image_page']==page

def test_source_license_and_media_host_are_bound():
    from api import image_catalogues
    photo = {'id':12,'url':'https://inaturalist-open-data.s3.amazonaws.com/photos/12/square.jpg',
             'license_code':'cc-by','attribution':'A. Photographer (CC BY)'}
    data = {'results':[{'photos':[photo],'taxon':{'name':'Animal'}}]}
    item, = image_catalogues.nature_rows(data)
    card,_ = public_images.image_card(item)
    assert 'medium.jpg' in card and 'A. Photographer' in card
    assert '![' not in public_images.image_card(dict(item,image_url=IMAGE))[0]
    photo['license_code']='cc-by-nc'
    assert image_catalogues.nature_rows(data)==[]
    assert image_catalogues.museum_rows({'data':[{'share_license_status':'Copyright'}]})==[]

def test_museum_fallback_uses_gold_as_illustration(monkeypatch):
    calls=[]
    def fetch(name,body,key,deadline,proxy,provider,has_alternative):
        calls.append((provider,key))
        if provider=='commons':
            raise TimeoutError()
        return True,{'results':[{'title':'馆藏金币'}]},False
    monkeypatch.setattr(web_tools,'_request',fetch)
    ok,result,charged=web_tools.request('web_image_search',{'query':'gold bullion US dollar'},'private key',time.monotonic()+10)
    assert calls==[('commons',''),('museum','')]
    assert ok and result['results'] and not charged
