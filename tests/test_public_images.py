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
