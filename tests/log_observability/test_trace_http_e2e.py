import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
from concurrent.futures import ThreadPoolExecutor
import urllib.request

from api.log_observability.trace import TraceContext, extract_trace, inject_trace_headers
from api.log_observability.schemas import TechnicalLog


def test_mock_mcp_http_server_receives_trace_headers_and_writes_audit(tmp_path):
    log_path = tmp_path / "mock_mcp_audit.jsonl"
    lock = threading.Lock()
    token = "Bearer e2e-fake-token-1234567890"

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length))
            ctx = extract_trace(dict(self.headers))
            rec = TechnicalLog.build(
                trace=ctx, ts="2026-12-27T01:00:00+00:00", server="mock_crm",
                tool=body["tool"], duration_ms=1.5, ok=True,
                params={"date_from": "2026-12-01", "department": "测试一部"},
                request_id="a04-mock-" + ctx.span_id[:6],
            )
            with lock, open(log_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(rec.to_dict(), ensure_ascii=False) + "\n")
            payload = json.dumps({"trace_id": ctx.trace_id, "span_id": ctx.span_id, "parent_span_id": ctx.parent_span_id}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("traceparent", ctx.traceparent)
            self.send_header("x-trace-id", ctx.trace_id)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    url = f"http://127.0.0.1:{srv.server_address[1]}/mcp"
    try:
        root = TraceContext.new_root(session_id="http-sess", turn_id="http-turn", run_id="http-run")

        def post(tool_id):
            tc = root.tool_call(tool_id)
            headers = inject_trace_headers({"Authorization": token, "Content-Type": "application/json"}, tc)
            data = json.dumps({"tool": "crm_query_view"}).encode()
            req = urllib.request.Request(url, data=data, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=5) as resp:
                return json.loads(resp.read().decode()), resp.headers.get("traceparent"), tc.span_id

        with ThreadPoolExecutor(max_workers=2) as ex:
            results = list(ex.map(post, ["tool-1", "tool-2"]))
        for body, tp, client_span in results:
            assert body["trace_id"] == root.trace_id
            assert body["parent_span_id"] == client_span
            assert tp.split("-")[1] == root.trace_id

        # 缺 header 时服务端生成新 trace_id，并在响应 traceparent 与日志中一致返回
        req = urllib.request.Request(url, data=b'{"tool":"crm_ask_metric"}', headers={"Authorization": token}, method="POST")
        with urllib.request.urlopen(req, timeout=5) as resp:
            fallback = json.loads(resp.read().decode())
            fallback_tp = resp.headers.get("traceparent")
        assert len(fallback["trace_id"]) == 32
        assert fallback_tp.split("-")[1] == fallback["trace_id"]
        assert fallback["parent_span_id"] is None
    finally:
        srv.shutdown()
        srv.server_close()
        t.join(timeout=5)

    lines = [json.loads(x) for x in log_path.read_text(encoding="utf-8").splitlines()]
    assert len(lines) == 3
    related = [x for x in lines if x["trace_id"] == root.trace_id]
    assert len(related) == 2 and {x["tool_call_id"] for x in related} == {"tool-1", "tool-2"}
    raw_text = log_path.read_text(encoding="utf-8")
    assert token not in raw_text and "测试一部" not in raw_text  # 部门被 HMAC
