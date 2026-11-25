"""Real App/API/PostgreSQL file loop; native/tool output is explicitly synthetic."""
import json
import os
from pathlib import Path
import socket
import subprocess
from threading import Thread
from time import monotonic, sleep

import uvicorn
from tests.test_ai_runtime import controlled
from tests.helpers import TEST_ADMIN_PASSWORD


def browser_loop(controlled,script):
    _,client,_,_=controlled
    with socket.socket() as listener:
        listener.bind(('127.0.0.1',0));listener.listen()
        server=uvicorn.Server(uvicorn.Config(client.app,log_level='error',lifespan='off'))
        thread=Thread(target=lambda:server.run(sockets=[listener]),daemon=True);thread.start()
        try:
            until=monotonic()+10
            while not server.started and monotonic()<until: sleep(.02)
            assert server.started
            output=Path(os.environ.get('H06_UI_OUTPUT','.scratch/h06-ui'));output.mkdir(parents=True,exist_ok=True)
            with (output/'stdout.log').open('w',encoding='utf-8') as stdout,(output/'stderr.log').open('w',encoding='utf-8') as stderr:
                result=subprocess.run(['node',script],timeout=150,stdout=stdout,stderr=stderr,
                    env={**os.environ,'H06_TEST_API':f'http://127.0.0.1:{listener.getsockname()[1]}','H06_TEST_PASSWORD':TEST_ADMIN_PASSWORD})
            assert result.returncode==0,(output/'stderr.log').read_text(encoding='utf-8')
            rows=json.loads((output/'stdout.log').read_text(encoding='utf-8'))
            assert len(rows)==2 and all(row['passed'] for row in rows)
        finally:
            server.should_exit=True;thread.join(timeout=10);assert not thread.is_alive()


def test_browser_workspace_files_actual_consumers(controlled):
    browser_loop(controlled,'scripts/check-workspace-files.mjs')


def test_browser_workspace_modes_actual_consumers(controlled):
    browser_loop(controlled,'scripts/check-workspace-modes.mjs')
