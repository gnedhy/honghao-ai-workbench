"""Public image lookup. Search providers receive canonical terms, never a conversation."""
import re
from urllib.parse import quote, urlsplit

from api import native_sources, web_tools

# Only these independently public concepts may cross from a mixed conversation.
TOPICS = {
    '黄金': ('黄金|金价|金条', 'gold bullion'), '美元': ('美元|美金', 'US dollar'),
    '人民币': ('人民币', 'Chinese yuan'), '白银': ('白银|银价', 'silver bullion'),
    '原油': ('原油|石油', 'crude oil'), '铜': ('铜价|电解铜', 'copper'),
    '风电': ('风电|风力发电', 'wind power'), '光伏': ('光伏|太阳能', 'photovoltaics'),
    '机器人': ('机器人', 'robot'), '半导体': ('半导体|芯片', 'semiconductor'),
    '小熊猫': ('小熊猫', 'red panda'), '大熊猫': ('大熊猫', 'giant panda'),
}
LOOKUP = re.compile(r'(?:(?:有没有|有无|有哪些|找|搜|查|提供|给我|看看|想看|看一下).{0,60}(?:图片|配图|照片|原图)|(?:图片|配图|照片|原图).{0,12}(?:看看|找|搜)|搜图|再找一张)')
FOLLOWUP = re.compile(r'(?:你|请|帮我|可以|去|再|搜索|搜|找|到|一些|一张|一下|相关|类似|刚才|上面|之前|那|这|的|新闻|报道|图片|配图|原图|给我|看看|看|吗|呢|[？，。、？！\s])+')
OFFLINE = re.compile(r'(?:不要|不许|不能|禁止|别|勿|无需|不用|不)(?:再|去|进行|使用)?(?:上网|联网|外发|外搜|搜索|搜图|外网)|仅限内部|仅用内部|离线')
ATTACHED = re.compile(r'附件|上传|截图|这张图|报价单|这份文件')
SPECIFIC = re.compile(r'第([一二三123])篇|那篇|这篇')
NEWS = re.compile(r'新闻|报道')
MD_IMAGE = re.compile(r'!\[[^\]\n]*\]\((https?://[^\s<>\)]+)\)')
HTML_IMAGE = re.compile(r'<img\b[^>]*\bsrc=["\'](https?://[^"\'<>\s]+)', re.I)


def topics(text):
    return [key for key, (pattern, _) in TOPICS.items() if re.search(pattern, text)]


def prior(db, run):
    row = db.execute("""SELECT r.native_sources,m.content FROM conversation_messages m
        LEFT JOIN task_runs r ON r.input_message_id=m.id AND r.status='completed'
        WHERE m.conversation_id=%s AND m.owner_id=%s AND m.role='user'
        AND m._order<(SELECT _order FROM conversation_messages WHERE id=%s)
        ORDER BY m._order DESC LIMIT 1""", (run['conversation_id'],run['owner_id'],run['input_message_id'])).fetchone()
    if not row:
        return [], []
    receipt, text = row
    receipt = receipt or {}
    saved = receipt.get('public_image_topics', [])
    question = native_sources.public_question(text)
    inherited = [key for key in TOPICS if key in saved]
    if not inherited and not (native_sources.PRIVATE_OR_OFFLINE.search(question) or ATTACHED.search(question) or OFFLINE.search(question)):
        inherited = topics(question)
    return inherited, receipt.get('image_articles',[])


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
    if not valid_url(origin) or urlsplit(origin).netloc != 'commons.wikimedia.org':
        return None
    label = plain(row.get('title','').removeprefix('File:')) or '相关配图'
    author, license_name = plain(row.get('author','')), plain(row.get('license',''))
    parts = [link('图片来源', origin), author, license_name]
    if valid_url(row.get('license_url')) and license_name:
        parts[-1] = link(license_name, row['license_url'])
    caption = ' · '.join(filter(None, parts))
    if valid_url(src) and urlsplit(src).scheme=='https' and urlsplit(src).netloc in ('upload.wikimedia.org','thumb.wikimedia.org') and author and license_name:
        caption = '!' + link(label,src) + '\n\n' + caption
    return caption, {'url':origin,'title':label}


def lookup(question, previous, articles, search):
    # Public terms inside a private product name or account record are not a public topic.
    clauses = re.split(r'[，,。；;\n]',question)
    public_clauses = [part for part in clauses if not (native_sources.PRIVATE_OR_OFFLINE.search(part)
                      or ATTACHED.search(part) or re.search(r'代号|保密|订单|项目编号|员工|供应商',part))]
    explicit = topics(' '.join(public_clauses))
    specific = SPECIFIC.search(question)
    keys = explicit or (previous if FOLLOWUP.fullmatch(question.strip()) or specific else [])
    receipt = {'public_image_topics':keys,'image_articles':articles if not explicit else [], 'web':[], 'web_reference_only':True,
               'public_image_requests':[]}
    call = search
    def search(tool, value):
        receipt['public_image_requests'].append({'tool':tool,'value':value})
        return call(tool,value)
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
        rows = search('web_image_search',' '.join(TOPICS[key][1] for key in keys))
        cards, originals = [], []
        seen = set()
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
        if originals:
            blocks.append('**报道原图**\n\n'+'\n\n'.join(originals))
        if cards or (not specific and not originals):
            blocks.append('**相关配图**\n\n'+'\n\n'.join(cards) if cards else '图片搜索暂时未完成。' if rows is None else '未找到匹配图片。')
    return '\n\n'.join(blocks),receipt
