"""Licensed public photo and museum catalogues, queried only with public terms."""
import json
import re
from pathlib import Path
from urllib.parse import urlencode, urlsplit

_TERMS = json.loads(Path(__file__).with_name('public_image_terms.json').read_text(encoding='utf-8-sig'))
TERMS = {**_TERMS['general'], **_TERMS['nature']}
NATURE = set(_TERMS['nature'].values())
SCIENTIFIC = {'giant panda':'Ailuropoda melanoleuca','red panda':'Ailurus fulgens'}
GOLD = {'gold bullion','gold bullion US dollar'}
MEDIA = {
    'commons.wikimedia.org': {'upload.wikimedia.org','thumb.wikimedia.org'},
    'www.inaturalist.org': {'inaturalist-open-data.s3.amazonaws.com'},
    'clevelandart.org': {'openaccess-cdn.clevelandart.org'},
    'www.clevelandart.org': {'openaccess-cdn.clevelandart.org'},
}

def providers(query):
    if query in SCIENTIFIC or query in NATURE:
        return ('nature','commons')
    return ('commons','museum') if query in GOLD else ('commons',)

def endpoint(provider, query, page):
    if provider == 'nature':
        return 'api.inaturalist.org','/v1/observations?'+urlencode({
            'taxon_name':SCIENTIFIC.get(query,query),'photo_license':'cc-by,cc-by-sa,cc0',
            'photos':'true','per_page':3,'page':page,'order_by':'id','order':'desc'})
    if provider == 'museum':
        return 'openaccess-api.clevelandart.org','/api/artworks/?'+urlencode({
            'q':'gold coin','has_image':1,'limit':3,'skip':(page-1)*3})
    return 'commons.wikimedia.org','/w/api.php?'+urlencode({
        'action':'query','format':'json','generator':'search','gsrsearch':query+' filetype:bitmap',
        'gsrnamespace':6,'gsrlimit':3,'gsroffset':(page-1)*3,'prop':'imageinfo','iiprop':'url|mime|extmetadata','iiurlwidth':640})

def nature_rows(data):
    rows = []
    for observation in data['results']:
        for photo in observation.get('photos',[]):
            license_name = photo.get('license_code')
            url = photo.get('url') or ''
            match = re.fullmatch(r'https://inaturalist-open-data\.s3\.amazonaws\.com/photos/(\d+)/square\.(jpg|jpeg|png)',url)
            if not match or license_name not in ('cc0','cc-by','cc-by-sa') or not photo.get('attribution'):
                continue
            if str(photo.get('id')) != match[1]:
                continue
            rows.append({'title':(observation.get('taxon') or {}).get('name') or '自然观察照片',
                         'image_url':url.replace('/square.','/medium.'),'original_url':url.replace('/square.','/original.'),
                         'source_url':'https://www.inaturalist.org/photos/'+match[1],
                         'author':photo['attribution'],'license':license_name.upper()})
            break
    return rows

def museum_rows(data):
    rows = []
    for item in data['data']:
        src = ((item.get('images') or {}).get('web') or {}).get('url') or ''
        origin = item.get('url') or ''
        if (item.get('share_license_status')=='CC0' and urlsplit(src).netloc=='openaccess-cdn.clevelandart.org'
                and urlsplit(origin).netloc in ('clevelandart.org','www.clevelandart.org')):
            rows.append({'title':'馆藏金币 · '+item['title'],'image_url':src,'source_url':origin,
                         'author':'The Cleveland Museum of Art','license':'CC0',
                         'license_url':'https://creativecommons.org/publicdomain/zero/1.0/'})
    return rows
