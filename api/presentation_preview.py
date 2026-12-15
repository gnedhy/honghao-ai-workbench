"""Render one authorized deck locally, including for browsers without an embedded PDF viewer."""
from base64 import b64encode
from collections import OrderedDict
from concurrent.futures import Future
import hashlib
from html import escape
import json
import os
from pathlib import Path
from secrets import token_urlsafe
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore, Lock, Thread
from time import monotonic

from fastapi.responses import HTMLResponse, StreamingResponse


_slots = BoundedSemaphore(2)
_lock = Lock()
_cache = OrderedDict()
_pending = {}
_CACHE_BYTES = 8 * 1024 * 1024


class PreviewBusy(Exception):
    pass


def _sandbox():
    system = Path('/usr/bin/bwrap')
    if system.is_file():
        return system
    from api.codex_runtime import BWRAP_HASH
    config = json.loads(Path(os.environ['HONGHAO_CODEX_CONFIG']).read_text())
    binary = Path(config['binary']).parent.parent / 'codex-resources/bwrap'
    if hashlib.sha256(binary.read_bytes()).hexdigest() != BWRAP_HASH:
        raise ValueError('Unrecognized renderer sandbox')
    return binary


def _figure(page, index, total):
    label = f'第 {index} 页，共 {total} 页'
    return (f'<figure><img alt="{label}" src="data:image/jpeg;base64,'.encode()
            + b64encode(page.read_bytes()) + f'"><figcaption>{label}</figcaption></figure>'.encode())


def _render_slides(path, first, pdf):
    with TemporaryDirectory() as output:
        command = [_sandbox(), '--unshare-all', '--die-with-parent', '--new-session',
                   '--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib',
                   '--symlink', 'usr/lib64', '/lib64', '--symlink', 'usr/bin', '/bin',
                   '--proc', '/proc', '--dev', '/dev', '--size', '134217728', '--tmpfs', '/tmp']
        for directory in ('/etc/fonts', '/etc/libreoffice', '/var/cache/fontconfig'):
            command.extend(['--ro-bind-try', directory, directory])
        converter = Path(__file__).parent / 'adapted_skills/convert.py'
        if pdf:
            command.extend(['--ro-bind', str(path.resolve()), '/tmp/slides.pdf'])
        else:
            command.extend(['--ro-bind', str(converter.resolve()), '/convert.py',
                            '--ro-bind', str(path.resolve()), '/input.pptx'])
        command.extend(['--bind', output, '/out',
                        '--chdir', '/tmp', '--', '/usr/bin/prlimit', '--as=2147483648',
                        '--fsize=33554432', '--cpu=25', '--', '/bin/sh', '-ec',
                        ('' if pdf else 'python3 /convert.py /input.pptx /tmp/slides.pdf /tmp/profile\n') +
                        'pages=$(pdfinfo /tmp/slides.pdf | sed -n \'s/^Pages:[[:space:]]*//p\')\n'
                        'test "$pages" -ge 1 && test "$pages" -le 200 || exit 1\n'
                        'pdftocairo -f 1 -l 1 -scale-to 1440 -jpeg -jpegopt quality=88 /tmp/slides.pdf /tmp/page\n'
                        'cp /tmp/page-*.jpg /out/first.jpg\n'
                        'echo "$pages" >/out/count.tmp && mv /out/count.tmp /out/count\n'
                        'if [ "$pages" -gt 1 ]; then pdftocairo -f 2 -scale-to 1440 -jpeg -jpegopt quality=88 /tmp/slides.pdf /tmp/page; fi\n'
                        'test "$(du -ck /tmp/page-*.jpg | tail -1 | cut -f1)" -le 32768\n'
                        'cp /tmp/page-*.jpg /out/'])
        directory = Path(output)
        count = directory / 'count'
        deadline = monotonic() + 35
        with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                              env={'HOME':'/tmp', 'TMPDIR':'/tmp', 'LANG':'C.UTF-8',
                                   'PATH':'/usr/bin:/bin', 'SAL_USE_VCLPLUGIN':'svp'}) as process:
            try:
                while not count.exists() and process.poll() is None:
                    try:
                        process.wait(timeout=min(.025, max(0, deadline - monotonic())))
                    except subprocess.TimeoutExpired:
                        if monotonic() >= deadline:
                            raise
                if not count.exists():
                    raise ValueError('Slide conversion failed')
                total = int(count.read_text())
                first.set_result(_figure(directory / 'first.jpg', 1, total))
                if process.wait(timeout=max(0, deadline - monotonic())):
                    raise ValueError('Slide rendering failed')
            finally:
                if process.poll() is None:
                    process.kill()
        pages = sorted(directory.glob('page-*.jpg'), key=lambda p: int(p.stem.split('-')[-1]))
        if len(pages) != total:
            raise ValueError('Incomplete presentation')
        return b''.join([first.result(), *(_figure(page, i, total) for i,page in enumerate(pages[1:],2))])


def _save(store, slides):
    """转好的页面存盘：附件不可变，服务重启后不用再转一次。"""
    store.parent.mkdir(parents=True, exist_ok=True)
    temporary = store.with_name(store.name + '.tmp')
    temporary.write_bytes(slides)
    temporary.replace(store)


def _produce(key, first, complete, store=None):
    try:
        path, pdf = key
        slides = _render_slides(path, first, pdf)
        if store is not None:
            try:
                _save(store, slides)
            except OSError:
                pass
        if sys.getsizeof(slides) <= _CACHE_BYTES:
            with _lock:
                _cache[key] = slides
                while sum(map(sys.getsizeof, _cache.values())) > _CACHE_BYTES:
                    _cache.popitem(last=False)
        complete.set_result(slides)
    except Exception as exc:
        if not first.done():
            first.set_exception(exc)
        complete.set_exception(exc)
    finally:
        with _lock:
            _pending.pop(key, None)
        _slots.release()


def warm(path, store, *, pdf=False):
    """提前把一份文件转成逐页图片存盘；已有存盘、或正在转的直接返回。"""
    key = (path, pdf)
    if store.is_file():
        return
    with _lock:
        if key in _pending or key in _cache:
            return
        job = _pending[key] = Future(), Future()
    _slots.acquire()
    _produce(key, *job, store)


def presentation_preview(path, name, headers, *, pdf=False, store=None):
    key = (path, pdf)
    nonce = token_urlsafe(18)
    template = Path(__file__).with_name('presentation_reader.html').read_text(encoding='utf-8')
    if pdf:
        template = template.replace('幻灯片', 'PDF 页面')
    start, end = template.split('@slides@')
    start = start.replace('@nonce@', nonce).replace('@name@', escape(name)).encode()
    end = end.replace('@nonce@', nonce).encode()
    policy = headers['Content-Security-Policy'] + f"; img-src data:; script-src 'nonce-{nonce}'"
    headers = {**headers, 'Content-Security-Policy': policy}
    # Each request has already authorized and verified this immutable version.
    with _lock:
        cached = _cache.get(key)
        if cached is not None:
            _cache.move_to_end(key)
        elif store is not None and store.is_file():
            try:
                cached = store.read_bytes()
            except OSError:
                cached = None
        job = _pending.get(key)
        leader = cached is None and job is None
        if leader:
            job = _pending[key] = Future(), Future()
    if cached is not None:
        return HTMLResponse(start + cached + end, headers=headers)
    first, complete = job
    if leader:
        if not _slots.acquire(timeout=3):
            with _lock:
                del _pending[key]
            first.set_exception(PreviewBusy())
        else:
            Thread(target=_produce, args=(key, first, complete, store), daemon=True).start()
    try:
        page = first.result(timeout=40)
    except PreviewBusy:
        return HTMLResponse('文件预览繁忙，请稍后重新打开。', status_code=503, headers=headers)
    except (OSError, KeyError, ValueError, subprocess.SubprocessError):
        return HTMLResponse('暂时无法生成页面预览。请重新打开，或下载原文件。', status_code=503, headers=headers)

    def contents():
        yield start + page
        try:
            slides = complete.result(timeout=40)
        except (OSError, KeyError, ValueError, subprocess.SubprocessError):
            yield '<p role="alert">其余页面加载失败，请重新打开或下载原文件。</p></main></div></html>'.encode()
            return
        yield memoryview(slides)[len(page):]
        yield end

    return StreamingResponse(contents(), media_type='text/html', headers=headers)
