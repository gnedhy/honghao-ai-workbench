"""Invalidate a user's sidebar after committed run transitions. Never stream business data."""
import asyncio

import anyio
import psycopg
from fastapi import HTTPException
from psycopg import sql

from api.postgres import connect


async def activity_stream(url, owner, authorize):
    connection = await asyncio.to_thread(connect, url)
    try:
        await asyncio.to_thread(connection.execute, sql.SQL("LISTEN {}").format(sql.Identifier('ai_activity_' + owner)))
        # Reading after LISTEN covers the initial load and missed events on reconnect.
        yield 'data: refresh\n\n'
        while True:
            with anyio.move_on_after(15) as interval:
                await anyio.wait_readable(connection.fileno())
            try:
                await asyncio.to_thread(authorize)
            except (HTTPException, psycopg.Error):
                return
            if interval.cancel_called:
                yield ': keepalive\n\n'
            else:
                def drain():
                    return any(True for _ in connection.notifies(timeout=0, stop_after=1))
                if await asyncio.to_thread(drain):
                    yield 'data: refresh\n\n'
    finally:
        connection.close()
