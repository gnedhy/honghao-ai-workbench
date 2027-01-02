"""Invalidate a user's sidebar after committed run transitions. Never stream business data."""
import asyncio

import anyio
import psycopg
from fastapi import HTTPException

from api.postgres import connect

CHANNEL = 'ai_activity'  # payload is the owner id
_LISTENERS = {}


def _open(url):
    connection = connect(url)
    try:
        connection.execute('LISTEN ' + CHANNEL)
    except BaseException:
        connection.close()
        raise
    return connection


def _discard(opening):
    if not opening.cancelled() and opening.exception() is None:
        opening.result().close()


class _Listener:
    """One database connection for every open page of this process; closed when the last page leaves."""

    def __init__(self, key, url):
        self.key, self.pages, self.closed = key, {}, False
        self.ready = asyncio.Event()
        self.task = asyncio.create_task(self._run(url))

    async def _run(self, url):
        connection = None
        try:
            opening = asyncio.ensure_future(asyncio.to_thread(_open, url))
            try:
                connection = await asyncio.shield(opening)
            except asyncio.CancelledError:
                opening.add_done_callback(_discard)
                raise
            self.ready.set()
            while True:
                await anyio.wait_readable(connection.fileno())
                changed = await asyncio.to_thread(lambda: {notice.payload for notice in connection.notifies(timeout=0)})
                for owner in changed:
                    for page in self.pages.get(owner, ()):
                        page.set()
        except (psycopg.Error, OSError):
            pass  # Every page ends its stream and reconnects, which reads the current state again.
        finally:
            self.close()
            if connection is not None:
                connection.close()

    def close(self):
        self.closed = True
        if _LISTENERS.get(self.key) is self:
            del _LISTENERS[self.key]
        self.ready.set()
        for pages in self.pages.values():
            for page in pages:
                page.set()

    def join(self, owner):
        page = asyncio.Event()
        self.pages.setdefault(owner, set()).add(page)
        return page

    def leave(self, owner, page):
        self.pages[owner].discard(page)
        if not self.pages[owner]:
            del self.pages[owner]
        if not self.pages:
            self.close()
            self.task.cancel()


async def activity_stream(url, owner, authorize):
    key = (asyncio.get_running_loop(), url)
    listener = _LISTENERS.get(key)
    if listener is None:
        listener = _LISTENERS[key] = _Listener(key, url)
    page = listener.join(owner)
    try:
        await listener.ready.wait()
        if listener.closed:
            return
        # Reading after LISTEN covers the initial load and missed events on reconnect.
        yield 'data: refresh\n\n'
        while True:
            try:
                await asyncio.wait_for(page.wait(), 15)
            except TimeoutError:
                pass
            changed = page.is_set()
            page.clear()
            if listener.closed:
                return
            try:
                await asyncio.to_thread(authorize)
            except (HTTPException, psycopg.Error):
                return
            yield 'data: refresh\n\n' if changed else ': keepalive\n\n'
    finally:
        listener.leave(owner, page)
