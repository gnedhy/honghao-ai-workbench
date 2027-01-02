"""读出 Excel 里公式算好的结果，供预览显示；公式只在隔离环境里计算，不改原文件。"""
from functools import lru_cache
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from api.presentation_preview import PreviewBusy, _sandbox, _slots

_CELL = re.compile(rb'<(?:\w+:)?c\b([^>]*[^/>])?>(.*?)</(?:\w+:)?c>', re.S)
_FORMULA = re.compile(rb'<(?:\w+:)?f[\s/>]')
_VALUE = re.compile(rb'<(?:\w+:)?v>[^<]')
_OUTPUT_BYTES = 33554432


def missing_results(path):
    """程序写出的表格只有公式、没有结果；Excel 自己保存的两样都有。"""
    with ZipFile(path) as archive:
        for name in archive.namelist():
            if not re.fullmatch(r'xl/worksheets/[^/]+\.xml', name):
                continue
            for attributes, body in _CELL.findall(archive.read(name)):
                # t="str" 且没有值，是公式算出的空文字，不算缺结果。
                if _FORMULA.search(body) and not _VALUE.search(body) and b't="str"' not in attributes:
                    return True
    return False


@lru_cache(maxsize=4)
def calculated(path):
    """返回算好结果的 xlsx 内容。文件版本不可变，同一路径算一次就够；失败不缓存。"""
    if not _slots.acquire(timeout=3):
        raise PreviewBusy()
    try:
        with TemporaryDirectory() as output:
            command = [_sandbox(), '--unshare-all', '--die-with-parent', '--new-session',
                       '--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib',
                       '--symlink', 'usr/lib64', '/lib64', '--symlink', 'usr/bin', '/bin',
                       '--proc', '/proc', '--dev', '/dev', '--size', '134217728', '--tmpfs', '/tmp']
            for directory in ('/etc/fonts', '/etc/libreoffice', '/var/cache/fontconfig'):
                command.extend(['--ro-bind-try', directory, directory])
            converter = Path(__file__).parent / 'adapted_skills/convert.py'
            command.extend(['--ro-bind', str(converter.resolve()), '/convert.py',
                            '--ro-bind', str(Path(path).resolve()), '/input.xlsx',
                            '--bind', output, '/out', '--chdir', '/tmp', '--',
                            '/usr/bin/prlimit', '--as=2147483648', f'--fsize={_OUTPUT_BYTES}', '--cpu=25', '--',
                            'python3', '/convert.py', '/input.xlsx', '/out/result.xlsx', '/tmp/profile'])
            subprocess.run(command, check=True, timeout=35, stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           env={'HOME': '/tmp', 'TMPDIR': '/tmp', 'LANG': 'C.UTF-8',
                                'PATH': '/usr/bin:/bin', 'SAL_USE_VCLPLUGIN': 'svp'})
            return (Path(output) / 'result.xlsx').read_bytes()
    finally:
        _slots.release()
