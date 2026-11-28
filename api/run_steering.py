"""Deliver supplemental user input to an existing native turn on its RPC reader thread."""
from concurrent.futures import Future
from dataclasses import dataclass, field
from datetime import UTC, datetime
from threading import Lock
from uuid import uuid4

from api.database import WorkspaceConflictError
from api.postgres import transaction


@dataclass
class Instruction:
    key: str
    text: str
    turn: str
    result: Future = field(default_factory=Future)
    rpc_id: int | None = None


class TurnInbox:
    def __init__(self):
        self.lock = Lock()
        self.pending = None
        self.closed = False

    def submit(self, key, text, inspect):
        with self.lock:
            turn = inspect()
            if turn is None:
                return {'accepted': True}
            if self.closed:
                raise WorkspaceConflictError('本轮已结束')
            item = self.pending
            if item is None:
                item = self.pending = Instruction(key, text, turn)
            elif (item.key, item.text) != (key, text):
                raise WorkspaceConflictError('上一条补充指令尚未确认')
        # A timeout is ambiguous. The HTTP client retries with the same key.
        return item.result.result(timeout=10)

    def dispatch(self, rpc, thread, turn, available):
        with self.lock:
            item = self.pending
            if item is None or item.rpc_id is not None:
                return
            if not available or item.turn != turn:
                self._reject()
                return
            item.rpc_id = rpc.send_request('turn/steer', {
                'threadId': thread, 'expectedTurnId': turn,
                'input': [{'type': 'text', 'text': item.text}],
            })

    def acknowledge(self, event, url, run):
        with self.lock:
            item = self.pending
            if item is None or item.rpc_id is None or 'method' in event or event.get('id') != item.rpc_id:
                return False
            result = event.get('result')
            if not isinstance(result, dict) or result.get('turnId') != item.turn:
                self._reject()
                return True
            with transaction(url, write=True) as db:
                db.execute("""INSERT INTO conversation_messages
                    (id,conversation_id,owner_id,role,mode,content,created_at,run_id,submission_key)
                    VALUES (%s,%s,%s,'user',%s,%s,%s,%s,%s)""", (
                    str(uuid4()), run['conversation_id'], run['owner_id'],
                    'work' if run['task_id'] else 'chat', item.text, datetime.now(UTC).isoformat(), run['id'], item.key))
            item.result.set_result({'accepted': True})
            self.pending = None
            return True

    def _reject(self):
        if self.pending:
            self.pending.result.set_exception(WorkspaceConflictError('当前轮次无法再接收这条补充指令'))
            self.pending = None

    def close(self):
        with self.lock:
            self.closed = True
            self._reject()
