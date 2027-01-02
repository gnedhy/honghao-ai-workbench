"""压缩包里能读的文字：只在内存里看，不解压到磁盘，也不运行里面的东西。"""
from io import BytesIO
from pathlib import PurePosixPath
from zipfile import ZipFile

# 聊天一次最多带 128 KiB 文字；压缩包先占这么多，放不下的只留文件名。
TEXT_BYTES, LISTED, FILE_BYTES, READ_BYTES = 90_000, 300, 20_000_000, 100_000_000


def _name(item) -> str:
    """Windows 自带的压缩用 GBK 存中文名，不转就是乱码。"""
    if item.flag_bits & 0x800:
        return item.filename
    try:
        return item.filename.encode("cp437").decode("gbk")
    except UnicodeError:
        return item.filename


def read_archive(raw: bytes, inspect, readable: tuple[str, ...]) -> tuple[list[str], str]:
    """返回（文件名，给 AI 读的文字）。加密的包直接说清楚。"""
    with ZipFile(BytesIO(raw)) as archive:
        entries = [item for item in archive.infolist() if not item.is_dir() and not item.filename.startswith("__MACOSX/")]
        if any(item.flag_bits & 1 for item in entries):
            raise ValueError("压缩包有密码，去掉密码再传")
        names = [_name(item) for item in entries]
        listed = "、".join(names[:LISTED]) + (f"，还有 {len(names) - LISTED} 个没列出" if len(names) > LISTED else "")
        parts, room, budget = [f"压缩包里有 {len(names)} 个文件：{listed}"], TEXT_BYTES, READ_BYTES
        for item, name in zip(entries, names):
            suffix = PurePosixPath(name).suffix.lower()
            if room <= 0 or suffix not in readable or not 0 < item.file_size <= min(FILE_BYTES, budget):
                continue
            budget -= item.file_size
            try:
                text = inspect("content" + suffix, archive.read(item))[0].encode()
            except Exception:  # 单个文件打不开，不影响读其他的
                continue
            parts.append(f"--- {name}\n" + text[:room].decode(errors="ignore") + ("\n（太长，后面省略）" if len(text) > room else ""))
            room -= len(text)
    return names, "\n\n".join(parts)
