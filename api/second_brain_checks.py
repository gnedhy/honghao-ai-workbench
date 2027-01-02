"""第二大脑里由程序核对的部分：原话、数字、型号、敏感内容。AI 说了不算，对不上就不写。"""
from __future__ import annotations

import re

MODEL = r"(?<![A-Za-z])(?!pH)[A-Z][A-Za-z]{0,4}-?\d+(?:-\d+)?[A-Z]?(?![A-Za-z])"
CHINESE = "零一二两三四五六七八九十百千"
SENSITIVE = r"(?<!\d)1\d{10}(?!\d)|\d{17}[\dXx]|底价|成本价|毛利|工资|薪资|绩效|密码|验证码|银行卡|身份证|已去掉"
UNCLEAR = "［看不清］"
_DIGITS = dict(zip("零一二两三四五六七八九", (0, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9)))


def redact(text: str) -> str:
    """密码、证件号、银行卡号在交给 AI 之前就去掉，哪里都不存。"""
    text = re.sub(r"((?:密码|口令|验证码|密钥)(?:是|为|[:：]))\s*\S+?(?=[，。,；;\s]|$)", r"\1[已去掉]", text)
    text = re.sub(r"\bsk-[A-Za-z0-9_-]{16,}", "[已去掉]", text)
    text = re.sub(r"(?<!\d)\d{17}[\dXx](?!\d)", "[已去掉证件号]", text)
    return re.sub(r"(?<!\d)\d{4}(?:[ -]?\d{4}){3}(?:[ -]?\d{1,3})?(?!\d)", "[已去掉卡号]", text)


def plain(text: str | None) -> str:
    return re.sub(r"[^\w%℃]", "", text or "")


def models(text: str | None) -> set[str]:
    return {found.replace("-", "") for found in re.findall(MODEL, text or "")}


def _chinese(word: str) -> str:
    total = digit = 0
    for letter in word:
        if letter in _DIGITS:
            digit = _DIGITS[letter]
        else:
            total += (digit or 1) * {"十": 10, "百": 100, "千": 1000}[letter]
            digit = 0
    return str(total + digit)


def numbers(text: str | None, chinese: bool = False) -> set[str]:
    """型号里的数字不算；chinese 时「三遍」也认成 3。"""
    text = re.sub(MODEL, " ", text or "")
    found = set(re.findall(r"\d+(?:\.\d+)?", text))
    if chinese:
        found |= {_chinese(word) for word in re.findall(f"[{CHINESE}]+", text)} | {_chinese(letter) for letter in text if letter in CHINESE[:11]}
    return {number.rstrip("0").rstrip(".") if "." in number else number for number in found}


def invented(text: str, source: str) -> str:
    """改写后多出来的数字或型号。"""
    if extra := numbers(text) - numbers(source, True):
        return "出现了来源里没有的数字：" + "、".join(sorted(extra))
    if extra := models(text) - models(source):
        return "出现了来源里没有的型号：" + "、".join(sorted(extra))
    return ""


def unsure(first: str, second: str) -> str:
    """同一张图读两遍，第二遍里没有的数字和型号算认不准。"""
    same_models = models(second)
    tidy = lambda number: number.lstrip("0") or "0"
    same_numbers = {tidy(number) for number in numbers(second)}

    def check(found: re.Match[str]) -> str:
        word = found.group()
        if re.fullmatch(MODEL, word):
            return word if word.replace("-", "") in same_models else UNCLEAR
        return word if tidy(next(iter(numbers(word)), word)) in same_numbers else UNCLEAR
    return re.sub(MODEL + r"|\d+(?:\.\d+)?", check, first)


def dropped(before: str, after: str, replaced: list[str]) -> list[str]:
    """旧规定里没说要换、改写后却不见了的半句。措辞小改不算，大半个词都找不到才算丢。"""
    after, lost = plain(after), []
    for part in re.split(r"[，。；;！!？?\n]", before):
        words = plain(part)
        if len(words) < 2 or any(word and plain(word) in words or words in plain(word) for word in replaced):
            continue
        pairs = [words[index:index + 2] for index in range(len(words) - 1)]
        if sum(pair in after for pair in pairs) < len(pairs) * .6:
            lost.append(part.strip())
    return lost


def standing(before: str, new: str, after: str) -> list[str]:
    """新口径改了某个量，旧的同类量却一个都没换掉，多半是新旧两个数字并排留着了。"""
    def amounts(text: str) -> dict[str, set[str]]:
        found: dict[str, set[str]] = {}
        for number, unit in re.findall(r"(\d+(?:\.\d+)?)\s*(毫米|厘米|分钟|小时|公斤|MPa|mm|[^\d\s.])", re.sub(MODEL, " ", text)):
            found.setdefault({"℃": "度", "°": "度", "遍": "次", "mm": "毫米"}.get(unit, unit), set()).add(number)
        return found
    old, fresh, now = amounts(before), amounts(new), amounts(after)
    return [number + unit for unit, numbers_ in fresh.items() if numbers_ - old.get(unit, set())
            for number in sorted(old.get(unit, set()) - numbers_) if old[unit] - numbers_ <= now.get(unit, set())]


def unrelated(replaced: list[str], new: str) -> list[str]:
    """说是被换掉、新说法里却几乎没提到的整句，多半是顺手删掉的，要再问一次。"""
    new, found = plain(new), []
    for word in replaced:
        words = plain(word)
        pairs = [words[index:index + 2] for index in range(len(words) - 1)]
        if len(words) >= 8 and sum(pair in new for pair in pairs) < len(pairs) * .4:
            found.append(word)
    return found


def everywhere(text: str) -> bool:
    """本人说了全公司都这样。"""
    return bool(re.search(r"全公司|公司上下|公司各部门|各部门都|所有部门|每个部门", text))


def misquoted(op: dict, mine: str, assistant: str, material: str) -> str:
    """每条都要有依据：原话确实在对话里，而且是他说的那个人说的。"""
    quote, said_by = plain(op.get("quote")), op.get("by")
    if any(UNCLEAR in str(op.get(key) or "") for key in ("title", "text", "quote")):
        return "原文这里看不清，这条不要写"
    if said_by == "本人说的":
        return "" if len(quote) >= 4 and quote in mine else "quote 不是本人说过的原话"
    if said_by == "资料里说的":
        return "" if len(quote) >= 4 and quote in material else "quote 不在资料原文里"
    if said_by == "本人认可的":
        if len(quote) < 4 or quote not in mine:
            return "quote 要写本人表示认可的那句原话，只回「好」「嗯」不算认可"
        adopted = plain(op.get("ai_quote"))
        return "" if len(adopted) >= 4 and adopted in assistant else "ai_quote 不是 AI 说过的原话"
    return "by 只能是 本人说的、本人认可的、资料里说的"


def private(text: str, names: frozenset[str] = frozenset()) -> str:
    """不能离开「我的」的内容。"""
    if re.search(SENSITIVE, text):
        return "有只能留在自己这里的内容"
    return "写了同事的名字，换成职务或去掉" if any(name in text for name in names) else ""


def keep_models(title: str, body: str, source: str) -> str:
    """来源写了产品型号、改写时漏了的，由程序补进标题。"""
    lost = [found for found in dict.fromkeys(re.findall(MODEL, source)) if found.replace("-", "") not in models(title + " " + body)]
    return "、".join(lost) + " " + title if lost else title
