"""Identify explicit file delivery requests; source filenames alone are not deliverables."""
import re
from pathlib import PurePosixPath


FORMATS = {
    'word': '.docx', 'docx': '.docx', 'ppt': '.pptx', 'pptx': '.pptx', 'powerpoint': '.pptx',
    'excel': '.xlsx', 'xlsx': '.xlsx', 'pdf': '.pdf', 'csv': '.csv', 'html': '.html',
    'markdown': '.md', 'md': '.md', 'txt': '.txt', 'png': '.png', 'jpg': '.jpg', 'jpeg': '.jpeg',
    'webp': '.webp', 'bmp': '.bmp', 'gif': '.gif', 'skill.md': '.zip',
}
FORMAT = re.compile(r'(?<![a-z0-9])(' + '|'.join(map(re.escape, FORMATS)) + r')(?![a-z0-9])', re.I)
ACTION = re.compile(r'(?:生成|制作|创建|导出|交付|输出|提供)(?!了?的)|保存为?|转(?:换)?(?:为|成)|写(?:出|成)|做(?:一|个|份|成)|(?:给我|需要|我要)(?:一[份个]|个|份)|出一份|整理成|(?:create|generate|export|deliver|save|produce)\b', re.I)
GENERIC = re.compile(r'文件|附件|文档|演示稿|可下载|下载链接|\b(?:file|document|attachment)\b', re.I)
NEGATION = re.compile(r'(?:不(?:用|必|要|需(?:要)?)|无需|禁止|暂缓|别|do not|without)\s*$', re.I)
TEXT_ONLY = re.compile(r'只(?:需|要)?在(?:对话|聊天|这里)(?:中)?(?:回复|回答|展示)|取消文件交付|不需要(?:任何)?(?:附件|文件)|只(?:要|需)文字回复|text.only reply', re.I)
DOWNLOAD = re.compile(r'(?:可供?下载|要能下载|下载(?:链接|版)|downloadable)', re.I)
HOW_TO = re.compile(r'(?:如何|怎么|怎样|how (?:do I|to))\s*$', re.I)


def requested_files(text, prior=()):
    """Each group requires one matching output; an empty group means any validated file."""
    required = list(prior)
    for clause in re.split(r'[，,。；;！？!?\n]', text):
        if TEXT_ONLY.search(clause) and not DOWNLOAD.search(clause):
            required.clear()
            continue
        action = ACTION.search(clause)
        prefix = clause[:action.start()] if action else ''
        if action and (NEGATION.search(prefix) or HOW_TO.search(prefix)):
            continue
        if not action and not DOWNLOAD.search(clause):
            continue
        target = clause[action.end():] if action else clause
        # Inputs before the delivery verb do not count. Also accept "Word 格式交付".
        formats = {FORMATS[m.lower()] for m in FORMAT.findall(target)}
        if not formats and re.search(r'(?:格式|形式)\s*$', prefix):
            formats = {FORMATS[m.lower()] for m in FORMAT.findall(prefix)}
        if formats:
            if re.search(r'或|任选|\bor\b', target, re.I):
                required.append(formats)
            else:
                required.extend({fmt} for fmt in sorted(formats))
        elif GENERIC.search(target) or DOWNLOAD.search(clause):
            required.append(set())
    return required


def fulfilled(required, names):
    actual = {PurePosixPath(name).suffix.lower() for name in names}
    return all(bool(actual) if not group else bool(group & actual) for group in required)
