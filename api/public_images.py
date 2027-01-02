"""Public image lookup. Search providers receive canonical terms, never a conversation."""
import re
from urllib.parse import quote, urlsplit

from api import image_catalogues, native_sources, web_tools

# Only these independently public concepts may cross from a mixed conversation.
TOPICS = {
    '黄金': ('黄金|金价|金条', 'gold bullion'), '美元': ('美元|美金', 'US dollar'),
    '人民币': ('人民币', 'Chinese yuan'), '白银': ('白银|银价', 'silver bullion'),
    '原油': ('原油|石油', 'crude oil'), '铜': ('铜价|电解铜', 'copper'),
    '风电': ('风电|风力发电', 'wind power'), '光伏': ('光伏|太阳能', 'photovoltaics'),
    '机器人': ('机器人', 'robot'), '半导体': ('半导体|芯片', 'semiconductor'),
    '小熊猫': ('小熊猫', 'red panda'), '大熊猫': (r'(?<!小)熊猫', 'giant panda'),
}
MEDIA_WORD = r'(?:图片|配图|照片|相片|原图|实拍(?:图)?|图像|高清图|示意图|图集|图)'
REQUEST_WORD = r'(?:找|搜|查|发|来|给|提供|展示|显示|想看|看看|看一下|看下|想要|我要|要一|只要|有没有|有无|有没|有哪|求|换)'
VISUAL = re.compile(r'长(?:什么|啥)样|什么样子|(?:(?:发|给|来|看|换)(?:我|一下)?(?:一|几|两|[1-9])(?:张|幅))(?:吧|吗|呢|就好|就行|可以吗)?[？?。！!]*$')
# 只说一个「图」字时要紧跟在「找、发、看」后面才算，「看看谁增长最快，用图说清楚」是要画图
LOOKUP = re.compile(REQUEST_WORD+r'.{0,80}?'+MEDIA_WORD[:-3]+')|'+REQUEST_WORD+r'[^，。；,;]{0,16}?(?<!用)图|'+MEDIA_WORD+r'.{0,18}?(?:给我|发来|看看|可以吗|有吗|在哪|来一张)|搜图')
MORE = re.compile(r'(?:再|另|换|更多|其他|其它|别的).{0,10}(?:一张|几张|一组|一批|一幅|一些|别的|其他|其它|类似|相关|更多)|^(?:还有吗|还有呢|更多)[？?。！!]*$')
SWITCH = re.compile(r'^(?:那|请|帮我)?(?:换成|改成|换个|换为|改看|换看|想看|还是看)')
FOLLOWUP = re.compile(r'(?:你|请|帮我|可以|去|再|搜索|搜|找|到|发|来|一些|几张|一张|一下|相关|类似|刚才|上面|之前|那|这|的|新闻|报道|图片|配图|原图|照片|给我|看看|看|吗|呢|[？，。、？！\s])+')
OFFLINE = re.compile(r'(?:不要|不许|不能|禁止|别|勿|无需|不用|不)(?:再|去|进行|使用)?(?:上网|联网|外发|外搜|搜索|搜图|外网)|仅限内部|仅用内部|离线')
ATTACHED = re.compile(r'附件|上传|截图|这张图|报价单|这份文件')
OTHER_ACTION = re.compile(r'(?:不想|不要|不用|别|无需)(?:再|帮我|去)?(?:发|找|搜|给|看|展示)|绘画|画[一个张成幅]|(?<![绘动])画(?:出|[^展片]{0,4}图(?!片))|[做作][一个张成][^的]{0,6}图(?!片)|用图|绘制|(?:柱状|柱形|条形|折线|曲线|趋势|饼|对比|甘特|雷达|散点|分布|架构)图|生[成产].{0,6}(?:图|照片)|修图|抠图|裁剪|放大|缩小|下载刚才|不要.{0,5}(?:图片|照片)|怎么看|怎么看待|流程图|思维导图|图表|图标|地图导航|图纸|图书|图谱|走势图')
SPECIFIC = re.compile(r'第([一二三123])(?:篇|条报道)|那篇|这篇')
NEWS = re.compile(r'新闻|报道')
MD_IMAGE = re.compile(r'!\[[^\]\n]*\]\((https?://[^\s<>\)]+)\)')
HTML_IMAGE = re.compile(r'<img\b[^>]*\bsrc=["\'](https?://[^"\'<>\s]+)', re.I)


def topics(text):
    found = [key for key, (pattern, term) in TOPICS.items()
             if re.search(pattern,text) or re.search(r'(?<![a-z])'+re.escape(term)+r'(?![a-z])',text,re.I)]
    if found:
        return found
    # Only an independently named public subject may leave as a dictionary term.
    subject = re.sub(r'^(?:(?:那|你|请|再|只要是|我想|帮我|给我|一下|一些|一组|[一二两三几]张|看|要|是)|'+SWITCH.pattern.removeprefix('^')+'|'+REQUEST_WORD+r')+', '',text.strip().strip('「」“”'))
    subject = re.split(r'(?:的)?(?:高清|真实|相关)?'+MEDIA_WORD+r'|长(?:什么|啥)样|什么样子|[，,。？！?]',subject,maxsplit=1)[0].strip(' 的')
    if subject in image_catalogues.TERMS:
        return [subject]
    return next(([cn] for cn,en in image_catalogues.TERMS.items() if subject and subject.casefold()==en.casefold()),[])


def explicitly_requests(text):
    return bool(not (OTHER_ACTION.search(text) or ATTACHED.search(text) or OFFLINE.search(text))
                and (LOOKUP.search(text) or (SPECIFIC.search(text) and re.search(MEDIA_WORD,text))
                     or (topics(text) and VISUAL.search(text)) or (re.search(MEDIA_WORD+r'[呢吗？?。！!]*$',text) and topics(text))))


def contextual_request(text):
    if OTHER_ACTION.search(text) or OFFLINE.search(text) or ATTACHED.search(text) or native_sources.PRIVATE_OR_OFFLINE.search(text):
        return False
    return bool(MORE.search(text) or (SWITCH.search(text) and topics(text))
                or VISUAL.search(text) or text.strip() in image_catalogues.TERMS or text.strip() in TOPICS)


def query_for(key):
    return TOPICS[key][1] if key in TOPICS else image_catalogues.TERMS[key]


def prior(db, run):
    row = db.execute("""SELECT r.native_sources,m.content FROM conversation_messages m
        LEFT JOIN task_runs r ON r.input_message_id=m.id AND r.status='completed'
        WHERE m.conversation_id=%s AND m.owner_id=%s AND m.role='user'
        AND m._order<(SELECT _order FROM conversation_messages WHERE id=%s)
        ORDER BY m._order DESC LIMIT 1""", (run['conversation_id'],run['owner_id'],run['input_message_id'])).fetchone()
    if not row:
        return [], [], 0
    receipt, text = row
    receipt = receipt or {}
    saved = receipt.get('public_image_topics', [])
    question = native_sources.public_question(text)
    inherited = [key for key in saved if key in TOPICS or key in image_catalogues.TERMS]
    if not inherited and not (native_sources.PRIVATE_OR_OFFLINE.search(question) or ATTACHED.search(question) or OFFLINE.search(question)):
        inherited = topics(question)
    return inherited, receipt.get('image_articles',[]), int(receipt.get('image_page',1)) if 'public_image_topics' in receipt else 0


def link(label, url):
    return '[' + label + '](' + quote(url,safe=":/?&=%+#@;,-._~") + ')'


def plain(value):
    return re.sub(r'[^\w\s.,·\-©]', '', str(value)).strip()[:140].replace('\n',' ')


def valid_url(url):
    try:
        return bool(native_sources.citation_host(url) and web_tools.validate('web_fetch', {'url':url}))
    except (TypeError, ValueError, UnicodeError):
        return False


def image_card(row):
    src, origin = row.get('image_url',''), row.get('source_url','')
    if not valid_url(origin) or urlsplit(origin).netloc not in image_catalogues.MEDIA or urlsplit(origin).scheme!='https':
        return None
    label = plain(row.get('title','').removeprefix('File:')) or '相关配图'
    author, license_name = plain(row.get('author','')), plain(row.get('license',''))
    parts = [link('图片来源', origin), author, license_name]
    if valid_url(row.get('license_url')) and license_name:
        parts[-1] = link(license_name, row['license_url'])
    caption = ' · '.join(filter(None, parts))
    if valid_url(src) and urlsplit(src).scheme=='https' and urlsplit(src).netloc in image_catalogues.MEDIA[urlsplit(origin).netloc] and author and license_name:
        caption = '!' + link(label,src) + '\n\n' + caption
        original = row.get('original_url')
        if valid_url(original) and urlsplit(original).scheme=='https' and urlsplit(original).netloc in image_catalogues.MEDIA[urlsplit(origin).netloc]:
            caption += ' · '+link('查看原图',original)
    return caption, {'url':origin,'title':label}


def lookup(question, previous, articles, search, previous_page=0):
    # Public terms inside a private product name or account record are not a public topic.
    clauses = re.split(r'[，,。；;\n]',question)
    public_clauses = [part for part in clauses if not (native_sources.PRIVATE_OR_OFFLINE.search(part)
                      or ATTACHED.search(part) or re.search(r'代号|保密|订单|项目编号|员工|供应商',part))]
    switch_at = next((i for i,part in enumerate(public_clauses) if SWITCH.search(part.strip())),None)
    if switch_at is not None:
        public_clauses = public_clauses[switch_at:]
    explicit = list(dict.fromkeys(key for part in public_clauses for key in topics(part.strip())))
    specific = SPECIFIC.search(question)
    keys = explicit or (previous if FOLLOWUP.fullmatch(question.strip()) or (previous_page and contextual_request(question) and not SWITCH.search(question)) or specific else [])
    receipt = {'public_image_topics':keys,'image_articles':articles if not explicit else [], 'web':[], 'web_reference_only':True,
               'public_image_requests':[]}
    call = search
    def search(tool, value, **options):
        receipt['public_image_requests'].append({'tool':tool,'value':value,**options})
        return call(tool,value,**options)
    if not keys and not (specific and articles):
        return '想找哪个公开主题或哪篇报道的图片？给我主题或报道标题就可以。', receipt
    blocks = []
    article_images = set()
    article = None
    if NEWS.search(question) or specific:
        if specific:
            n = '一二三'.find(specific[1])+1 if specific[1] in ('一','二','三') else int(specific[1] or 1)
            rows = articles[n-1:n] if specific[1] or len(articles)==1 else []
            if not rows:
                return '请指明是哪篇报道，可以给我标题或在上一轮来源中的序号。', receipt
        else:
            rows = search('web_search', ' '.join(keys)+' 新闻')
            if rows is None:
                blocks.append('新闻搜索暂时未完成。')
            rows = native_sources.display_sources(rows or [])
        rows = [r for r in rows if valid_url(r.get('url'))][:3]
        receipt['image_articles'] = rows
        receipt['web'].extend(rows)
        if rows:
            article = rows[0]
            # Only open a provider-returned public article. Never forward a user URL or query string.
            parsed = urlsplit(article['url'])
            page = search('web_fetch',article['url']) if not (parsed.query or parsed.fragment) else None
            content = (page or {}).get('content','')
            article_images = {m[1] for pattern in (MD_IMAGE,HTML_IMAGE) for m in pattern.finditer(content)
                              if valid_url(m[1]) and not re.search(r'logo|avatar|banner|pixel|tracking|favicon|qrcode',m[1],re.I)}
            has_image = bool(article_images)
            lines = [plain(r.get('title',''))+' · '+link('去原文看图' if i==0 and has_image else '查看报道',r['url']) for i,r in enumerate(rows)]
            blocks.append('**相关报道**\n\n'+'\n\n'.join(lines))
            if specific and not has_image:
                blocks.append('已定位报道，尚未核实报道原图。')
                return '\n\n'.join(blocks),receipt
        elif not blocks:
            blocks.append('未找到匹配的报道。')
    if keys:
        query = ' '.join(query_for(key) for key in keys)
        page = previous_page+1 if MORE.search(question) and keys==previous else 1
        if page>100:
            receipt['image_page'] = previous_page
            return '已到图库检索范围的末尾，可以换个主题。',receipt
        receipt['image_page'] = page
        rows = search('web_image_search',query,**({'page':page} if page>1 else {}))
        cards, originals = [], []
        seen = set()
        count = re.search(r'([一两二三123])(?:张|幅)',question)
        limit = {'一':1,'1':1,'两':2,'二':2,'2':2}.get(count[1],3) if count else 3
        for item in rows or []:
            card = image_card(item)
            if card and card[1]['url'] not in seen:
                seen.add(card[1]['url'])
                verified = article and any(u and u in article_images for u in (item.get('image_url'),item.get('original_url')))
                if verified:
                    originals.append(card[0]+' · '+link('报道原文',article['url']))
                elif not specific:
                    cards.append(card[0])
                else:
                    continue
                receipt['web'].append(card[1])
                if len(cards)+len(originals)>=limit:
                    break
        if originals:
            blocks.append('**报道原图**\n\n'+'\n\n'.join(originals))
        if cards:
            heading = '黄金主题配图 · 馆藏金币' if all('clevelandart.org/art/' in card for card in cards) else '相关配图'
            blocks.append('**'+heading+'**\n\n'+'\n\n'.join(cards))
        elif not specific and not originals:
            if rows is None:
                url = 'https://commons.wikimedia.org/wiki/Special:MediaSearch?type=image&search='+quote(query)
                blocks.append('图片搜索暂时未完成，图库未返回结果。'+link('打开图库搜索',url))
            else:
                blocks.append('未找到匹配图片。')
    return '\n\n'.join(blocks),receipt
