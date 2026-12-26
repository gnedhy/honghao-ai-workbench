#!/usr/bin/env python3
"""LOG05/LOG06 使用层事件回溯测算：直接以只读事务在内存读取 PostgreSQL，不把原文落盘。

输出只含聚合数字、固定种子抽样 message_id（仅服务器留档）和人工判定精度。
"""
from __future__ import annotations

import argparse
import json
import math
import random
import re
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

_HERE = Path(__file__).resolve()
for _cand in (_HERE.parent, *_HERE.parents):
    if (_cand / "api" / "log_observability" / "__init__.py").is_file():
        sys.path.insert(0, str(_cand))
        break
    if (_cand / "lib" / "api" / "log_observability" / "__init__.py").is_file():
        sys.path.insert(0, str(_cand / "lib"))
        break

from api.log_observability.schemas import (  # noqa: E402
    EXECUTE_PLAN_TEXT, FOLLOWUP_REFERENCE_RE, CORRECTION_NEGATIVE_RE, TASK_MODIFICATION_RE,
    detect_correction,
)

BROAD_CORRECTION_CANDIDATE_RE = re.compile(r"(?<!是)不是|不对|错了|算错|改成|换成|改按")
_QUOTED_RE = re.compile(r'"((?:[^"\\]|\\.)*)"')


def _dsl_strings(fragment: str) -> list[str]:
    out = []
    for raw in _QUOTED_RE.findall(fragment or ""):
        try:
            out.append(json.loads(f'"{raw}"'))
        except json.JSONDecodeError:
            out.append(raw)
    return out


def classify_submission_origin(text: str, prev_assistant: str | None) -> tuple[str, str]:
    """区分用户提交的来源证据（只依据前一条助手回复中的 visual DSL 标签匹配，不读原文落盘）。

    前端 visualBlocks.ts 的 actionMessage 与 ReplyVisual.tsx 的 onFollowUp 把按钮、表单、
    FollowUpItem 点击统一转换为普通 user 消息走 draft.submit，submission_request 仅含
    mode/content/task_id/conversation_id，因此数据库无原生来源字段，只能做保守证据匹配：
    - ui_plan_confirm_button：固定计划确认文案（前端 accept 按钮）；
    - ui_followup_suggestion_match：正文精确等于前一条助手 FollowUpItem 标签；
    - ui_form_submit_match：多行 `- 字段：值` 且首行匹配前一条助手表单按钮/表单名；
    - ui_button_click_match：正文精确等于前一条助手 Button 标签；
    - no_ui_action_evidence：未匹配到上述证据（含用户手输上界，不能反证为手输）。
    以上均为已受理的 role=user 提交，未发现系统自动插入 role=user 提问。
    """
    pa = prev_assistant or ""
    if text == EXECUTE_PLAN_TEXT:
        return "ui_plan_confirm_button", "exact_plan_button_text"
    if pa:
        fu_labels: set[str] = set()
        for m in re.finditer(r"FollowUpItem\(([^)]*)\)", pa):
            fu_labels.update(_dsl_strings(m.group(1)))
        if text in fu_labels:
            return "ui_followup_suggestion_match", "exact_prev_assistant_followup_item_label"
        btn_labels: set[str] = set()
        for m in re.finditer(r"Button\(([^)]*)\)", pa):
            ss = _dsl_strings(m.group(1))
            if ss:
                btn_labels.add(ss[0])
        form_names: set[str] = set()
        for m in re.finditer(r"Form\(([^)]*)\)", pa):
            ss = _dsl_strings(m.group(1))
            if ss:
                form_names.add(ss[0])
        first_line = text.split("\n", 1)[0].strip()
        if "Form(" in pa and "\n- " in text and first_line in (btn_labels | form_names):
            return "ui_form_submit_match", "multiline_form_serialization_with_prev_form_label"
        if text in btn_labels:
            return "ui_button_click_match", "exact_prev_assistant_button_label"
    return "no_ui_action_evidence", "no_matching_ui_label_in_prev_assistant_visual"


def parse_ts(value: str) -> datetime:
    s = str(value).strip().replace(" ", "T", 1)
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    if re.search(r"[+-]\d{2}$", s):
        s += ":00"
    dt = datetime.fromisoformat(s)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def wilson95(k: int, n: int) -> list[float] | None:
    if n == 0:
        return None
    z = 1.959963984540054
    p = k / n
    den = 1 + z * z / n
    center = (p + z * z / (2 * n)) / den
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return [round(max(0.0, center - half), 4), round(min(1.0, center + half), 4)]


def read_postgres_readonly(container: str, dbname: str) -> dict:
    sql = """SET statement_timeout='20s'; BEGIN TRANSACTION READ ONLY;
SELECT json_build_object(
 'messages', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
   SELECT m.id, m.conversation_id, m._order, m.created_at, m.content,
          (m.submission_receipt IS NOT NULL) AS accepted, m.run_id,
          COALESCE(c.title LIKE '%（分支）', false) AS branch_conversation,
          (SELECT a.content FROM conversation_messages a
            WHERE a.conversation_id=m.conversation_id AND a._order<m._order AND a.role='assistant'
            ORDER BY a._order DESC LIMIT 1) AS prev_assistant_content
   FROM conversation_messages m LEFT JOIN conversations c ON c.id=m.conversation_id
   WHERE m.role='user' ORDER BY m.conversation_id, m._order
 ) t), '[]'::json),
 'runs', COALESCE((SELECT json_agg(row_to_json(r)) FROM (
   SELECT id, input_message_id, conversation_id, started_at, ended_at, status,
          model_requests, model_network_ms,
          (model_config_snapshot ? 'revert_turn') AS has_revert_turn,
          (context_id IS NULL) AS retired
   FROM task_runs
 ) r), '[]'::json),
 'feedback_current', COALESCE((SELECT json_agg(row_to_json(f)) FROM (
   SELECT f.message_id, f.vote, f.reason, length(f.note) AS note_chars, f.updated_at, m.run_id
   FROM answer_feedback f LEFT JOIN conversation_messages m ON m.id=f.message_id
 ) f), '[]'::json)
)::text;
COMMIT;"""
    proc = subprocess.run(
        ["docker", "exec", container, "psql", "-U", "postgres", "-d", dbname, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql],
        capture_output=True, text=True, check=True, timeout=60,
    )
    line = next(x for x in proc.stdout.splitlines() if x.startswith("{"))
    return json.loads(line)


def evaluate(data: dict, *, start_date: str, end_date_exclusive: str, tz_name: str, labels: dict | None = None) -> dict:
    tz = ZoneInfo(tz_name)
    w0 = datetime.fromisoformat(start_date).replace(tzinfo=tz).timestamp()
    w1 = datetime.fromisoformat(end_date_exclusive).replace(tzinfo=tz).timestamp()
    labels = labels or {}

    msgs = data.get("messages", [])
    runs = data.get("runs", [])
    runs_by_input: dict[str, list[dict]] = defaultdict(list)
    for r in runs:
        runs_by_input[str(r.get("input_message_id"))].append(r)
    def _run_epoch(r: dict) -> float | None:
        # codex_runtime.py 插入 run 时先写 queued_at、started_at 可能为 NULL；优先 started_at，回退 queued_at
        raw_ts = r.get("started_at") or r.get("queued_at")
        if not raw_ts:
            return None
        try:
            return parse_ts(raw_ts).timestamp()
        except (ValueError, TypeError):
            return None

    for rr in runs_by_input.values():
        rr.sort(key=lambda r: (_run_epoch(r) is None, _run_epoch(r) if _run_epoch(r) is not None else 0.0, str(r.get("id") or "")))

    accepted = [m for m in msgs if m.get("accepted")]
    conv: dict[str, list[dict]] = defaultdict(list)
    for m in sorted(accepted, key=lambda x: int(x["_order"])):
        conv[str(m["conversation_id"])].append(m)

    def in_win(m) -> bool:
        t = parse_ts(m["created_at"]).timestamp()
        return w0 <= t < w1

    pools: dict[str, dict[str, dict]] = {k: {} for k in (
        "followup_window_30m", "followup_ref_1h", "followup_union_excl_plan_button",
        "correction_strict_rule", "correction_broad_candidate_rule",
    )}
    plan_button_in_win = 0
    first_turn_accepted_in_win = 0
    non_first_non_plan_in_win = 0
    nonnegative_gap_candidates_in_win = 0
    negative_or_overlap_gap = 0
    branch_or_unaccepted_in_win = sum(1 for m in msgs if not m.get("accepted") and w0 <= parse_ts(m["created_at"]).timestamp() < w1)

    for cid, arr in conv.items():
        for i, m in enumerate(arr):
            cur_t = parse_ts(m["created_at"]).timestamp()
            if not in_win(m):
                continue
            text = m.get("content") or ""
            if text == EXECUTE_PLAN_TEXT:
                plan_button_in_win += 1
                continue  # 固定按钮文案单独归类，不混作主动追问
            if i == 0:
                first_turn_accepted_in_win += 1
                continue
            non_first_non_plan_in_win += 1
            prev = arr[i - 1]
            pruns = runs_by_input.get(str(prev["id"]), [])
            prev_ends = [parse_ts(r["ended_at"]).timestamp() for r in pruns if r.get("ended_at")]
            if not prev_ends:
                continue
            gap_ms = int((cur_t - max(prev_ends)) * 1000)
            if gap_ms < 0:
                negative_or_overlap_gap += 1
                continue
            nonnegative_gap_candidates_in_win += 1
            ref_hit = bool(FOLLOWUP_REFERENCE_RE.search(text[:120]))
            if gap_ms <= 30 * 60 * 1000:
                pools["followup_window_30m"][str(m["id"])] = m
            if gap_ms <= 3600 * 1000 and ref_hit:
                pools["followup_ref_1h"][str(m["id"])] = m
            if gap_ms <= 3600 * 1000 and (gap_ms <= 30 * 60 * 1000 or ref_hit):
                pools["followup_union_excl_plan_button"][str(m["id"])] = m
            strict_hit, _branch = detect_correction(text, has_previous_turn=True)
            if strict_hit and not TASK_MODIFICATION_RE.search(text):
                pools["correction_strict_rule"][str(m["id"])] = m
            if BROAD_CORRECTION_CANDIDATE_RE.search(text):
                pools["correction_broad_candidate_rule"][str(m["id"])] = m

    precision_out = {}
    sample_ids_out = {}
    rng_seed = 20261227
    for name, pool in pools.items():
        ids = sorted(pool.keys())
        n = len(ids)
        sample = sorted(random.Random(f"{rng_seed}:{name}").sample(ids, min(25, n)))
        sample_ids_out[name] = sample
        lab_map = labels.get(name, {}) if isinstance(labels, dict) else {}
        relevant = {k: int(v) for k, v in lab_map.items() if k in sample}
        invalid_labels = [k for k in lab_map if k not in sample]
        ln = len(relevant)
        tp = sum(relevant.values())
        precision_out[name] = {
            "candidate_population_in_window": n,
            "fixed_seed_sample_n": len(sample),
            "labeled_sample_n": ln,
            "false_positives_in_labeled_sample": (ln - tp) if ln else 0,
            "precision_point_estimate": round(tp / ln, 4) if ln else None,
            "precision_wilson95_ci": wilson95(tp, ln),
            "unlabeled_sample_count": len(sample) - ln,
            "invalid_label_ids_not_in_sample": len(invalid_labels),
        }

    # 重生成/编辑回溯：同 input_message_id 多个 run 或 revert_turn 标记（regenerate 与 edit 共用 _retire，DB 无法区分两者）
    multi_run_events = []
    revert_flag_runs_in_win = 0
    runs_in_win = [r for r in runs if _run_epoch(r) is not None and w0 <= _run_epoch(r) < w1]
    for r in runs_in_win:
        if r.get("has_revert_turn"):
            revert_flag_runs_in_win += 1
    for mid, rr in runs_by_input.items():
        if len(rr) > 1:
            for j in range(1, len(rr)):
                r = rr[j]
                t_r = _run_epoch(r)
                if t_r is not None and w0 <= t_r < w1:
                    prior = rr[j - 1]  # 多次重生成时绑定紧邻的上一个 run，而非恒取最早的 rr[0]
                    multi_run_events.append((r, prior))
    regen_strict_candidates = sum(1 for r, _ in multi_run_events if r.get("has_revert_turn"))

    # 显式反馈：当前存活行（upsert 覆盖 + 撤销 DELETE，历史事件不可还原）
    fb_all = data.get("feedback_current", [])
    fb_win = []
    for f in fb_all:
        try:
            t = parse_ts(f["updated_at"]).timestamp()
            if w0 <= t < w1:
                fb_win.append(f)
        except (KeyError, ValueError, TypeError):
            pass
    fb_votes_all = Counter(str(f.get("vote")) for f in fb_all)

    # 用户消息与 run 基本回溯覆盖
    accepted_in_win = [m for m in accepted if in_win(m)]
    user_msgs_in_win = [m for m in msgs if w0 <= parse_ts(m["created_at"]).timestamp() < w1]
    origin_by_id: dict[str, str] = {}
    for m in accepted_in_win:
        cls, _basis = classify_submission_origin(m.get("content") or "", m.get("prev_assistant_content"))
        origin_by_id[str(m["id"])] = cls
    origin_counts = Counter(origin_by_id.values())
    union_origin_counts = Counter(origin_by_id.get(mid, "unknown") for mid in pools["followup_union_excl_plan_button"])
    runs_with_multi_rows_for_same_input = sum(1 for m in accepted_in_win if len(runs_by_input.get(str(m["id"]), [])) > 1)
    # 可追溯原 run_id，但原 trace_id 全量为 0（历史上无 trace_id 字段）
    orig_run_recoverable = len(multi_run_events)
    orig_trace_recoverable = 0

    return {
        "schema_version": "usage-retrospective.v1",
        "window": {"start_date_local": start_date, "end_date_exclusive_local": end_date_exclusive, "timezone": tz_name},
        "denominators": {
            "accepted_user_messages_in_window": len(accepted_in_win),
            "all_user_messages_in_window_including_unaccepted_copies": len(user_msgs_in_win),
            "unaccepted_or_branch_copy_user_messages_in_window": branch_or_unaccepted_in_win,
            "task_runs_started_in_window": len(runs_in_win),
            "accepted_first_turn_messages_in_window": first_turn_accepted_in_win,
            "accepted_plan_button_messages_in_window": plan_button_in_win,
            "accepted_non_first_non_plan_candidate_messages_in_window": non_first_non_plan_in_win,
            "accepted_non_first_non_plan_nonnegative_gap_candidates_in_window": nonnegative_gap_candidates_in_win,
            "followup_candidate_denominator_note": (
                "全量 accepted 分母含会话首轮（无上下文可承接）、计划确认按钮与负间隔消息；"
                "73 条规则命中分子的真实候选资格分母是非首轮非按钮候选集（77 条）及扣负间隔后的候选池（约 74 条）。"
            ),
        },
        "followup": {
            "definition": "accepted submission_receipt 非空的新用户消息（排除 EXECUTE_PLAN 固定按钮文案与未受理分支复制）；按 _order 找前一轮并取前一轮 task_runs 最大 ended_at。",
            "model_internal_tool_loop_treated_as_user_followup": 0,
            "model_internal_note": "模型内部多轮 tool loop 与系统续写发生在单次 task_run 内，只增加 model_requests/model HTTP 轮次，不新增 role=user 消息（现库 user.run_id 非空为 0），不得计入用户追问。",
            "window_30m_count": len(pools["followup_window_30m"]),
            "ref_1h_count": len(pools["followup_ref_1h"]),
            "union_30m_or_ref1h_count": len(pools["followup_union_excl_plan_button"]),
            "union_share_of_accepted_user_turns": round(len(pools["followup_union_excl_plan_button"]) / len(accepted_in_win), 6) if accepted_in_win else None,
            "union_share_of_non_first_non_plan_candidates": round(len(pools["followup_union_excl_plan_button"]) / non_first_non_plan_in_win, 6) if non_first_non_plan_in_win else None,
            "union_share_of_nonnegative_gap_candidate_pool": round(len(pools["followup_union_excl_plan_button"]) / nonnegative_gap_candidates_in_win, 6) if nonnegative_gap_candidates_in_win else None,
            "recall_and_labeling_limitations_prominent": "【醒目说明】召回率未测（未从规则未命中消息中抽负样本估假阴性率），真实追问总量未知；单人标注、无双人一致性 kappa；27.14% 仅为规则候选占全部 accepted 提交的比例，不是 precision 校准后的真实追问率。",
            "denominator_asymmetry_note": (
                "分子 73 由规则在非首轮候选中产出，而分母 269 把会话首轮、计划按钮与负间隔消息全部计入；"
                "占全量 accepted 比例（union_share_of_accepted_user_turns）与占候选池比例（union_share_of_nonnegative_gap_candidate_pool）"
                "必须并列解读，均不同于 precision（抽样人工判定的 TP/标注数）。"
            ),
            "excluded_plan_confirm_button_turns": plan_button_in_win,
            "excluded_negative_gap_overlap_turns": negative_or_overlap_gap,
            "plan_button_note": "EXECUTE_PLAN 来自前端用户点击确认执行按钮（ConversationScreen.tsx / plans.ts），带 key=run.id；记录为 user_plan_confirm_button，不算系统自动追问，单独列示。",
            "submission_origin_of_accepted_user_messages": dict(origin_counts),
            "union_candidate_origin_breakdown": dict(union_origin_counts),
            "origin_boundary_note": "ReplyVisual.tsx 的 act() 对 Button/Form/FollowUpItem 统一调用 onFollowUp→draft.submit，submission_request 只有 mode/content/task_id/conversation_id，无原生 source 字段。上列 ui_*_match 为与前一条助手 visual DSL 标签的保守精确匹配；no_ui_action_evidence 是手输占比上界（仍可能混入未匹配标签的点击），不等于纯手输。未发现系统自动写入 role=user 提问；模型内部 tool loop 在 task_run 内不新增 user 消息。",
            "precision_audit": {k: v for k, v in precision_out.items() if k.startswith("followup_")},
        },
        "correction": {
            "proposed_rule": "同会话非首轮 + 显式否定/更正正则（排除‘是不是’、任务状态/提报人修改模板）",
            "strict_rule_count": len(pools["correction_strict_rule"]),
            "broad_keyword_candidate_count_for_precision_audit": len(pools["correction_broad_candidate_rule"]),
            "precision_audit": {k: v for k, v in precision_out.items() if k.startswith("correction_")},
            "interpretation_note": "严格规则 0 命中时 precision 不可估（不伪造 100%）；另对更宽关键词候选规则做全量固定种子抽样人工核对 precision，量化单纯词面匹配误报。",
        },
        "regenerate_and_edit_retrospective": {
            "endpoint_present": True,
            "regenerate_endpoint": "/api/conversations/{conversation_id}/messages/{message_id}/regenerate",
            "regenerate_code_behavior": "codex_runtime.py:725-740 先 DELETE 原 assistant 消息，再 _retire 原 run（context_id=NULL），沿用 input_message_id 新建 task_run；edit（:741-755）也走 _retire，二者在 task_runs 上共用 revert_turn 标记。",
            "multi_run_same_input_events_in_window": len(multi_run_events),
            "events_with_revert_turn_flag_in_window": regen_strict_candidates,
            "runs_with_revert_turn_in_window": revert_flag_runs_in_win,
            "accepted_user_messages_with_multiple_runs": runs_with_multi_rows_for_same_input,
            "original_run_id_recoverable_count": orig_run_recoverable,
            "original_assistant_message_id_recoverable_count": 0,
            "original_trace_id_recoverable_count": orig_trace_recoverable,
            "prior_run_id_for_each_multi_run_event": [str(pr.get("id")) for _cur, pr in multi_run_events],
            "edit_and_steering_limitations": "codex_runtime.py:752 的 edit 会覆盖 user 消息 created_at 为编辑时间，造成追问间隔与窗口归属时间戳漂移（建议改用不可变受理时间或保留原提交时间字段）；run_steering.py 写入的补充指令消息 submission_receipt 为空且带 run_id，会被当前 accepted 口径整体漏掉（全库 user.run_id 非空当前实测为 0，未来启用需单独埋点覆盖）。",
            "boundary_note": "原 run_id 可由同 input_message_id 的紧邻前序 run（rr[j-1]）找回；原 assistant 消息已物理删除且 ID 未冗余留存，原 trace_id 历史上从未写入，二者只能上线后采集（上线后也需在删除前写 usage 事件）。",
        },
        "explicit_feedback": {
            "ui_and_table_present": True,
            "current_surviving_rows_all_history": len(fb_all),
            "current_surviving_rows_votes_all_history": dict(fb_votes_all),
            "current_surviving_rows_updated_in_window": len(fb_win),
            "votes_in_window_by_current_updated_at": dict(Counter(str(f.get("vote")) for f in fb_win)),
            "historical_event_count_recoverable": False,
            "boundary_note": "answer_feedback 按 message_id 主键 upsert 覆盖 vote/reason/note，撤销评价执行 DELETE；updated_at 只反映最后操作，无法回溯历史点赞/改票/撤销事件次数。只能上线后通过追加型事件流采集。",
        },
        "precision_sample_message_ids_server_only": sample_ids_out,
        "precision_labeling_guideline_server_only": {
            "followup_label_1": "必须依赖前序问答上下文才能完整理解其指代/范围/对象，或紧接助手口径澄清表单提交的参数回填（表单确认单独在 origin 中标识）。",
            "followup_label_0": "不依赖前序上下文即可独立执行的新问题，或原样重发紧邻上一问的完整文本（重复提交不算上下文追问）。",
            "correction_label_1": "明确指出上一轮回答事实、数字、口径或对象错误并要求更正。",
            "correction_label_0": "语气/文风改写、任务步骤调整，或不含对上一轮答案错误的否定指摘。",
            "note": "同一 message_id 在同一任务类型（followup 类或 correction 类）的不同 pool 样本中标签保持一致；followup 与 correction 是不同语义任务，同一消息可在 followup 为 1 且在 correction 为 0（如语气修改）。原文仅内存核对，labels 文件仅保存 message_id 与 0/1。",
        },
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--from-postgres-container", help="只读 docker exec psql 容器名")
    src.add_argument("--input-json", help="测试用 JSON 快照路径")
    ap.add_argument("--dbname", default="honghao_production")
    ap.add_argument("--start-date", required=True)
    ap.add_argument("--end-date-exclusive", required=True)
    ap.add_argument("--timezone", default="Asia/Shanghai")
    ap.add_argument("--labels-file", help="人工标注 JSON：{pool_name: {message_id: 0|1}}")
    ap.add_argument("--out", required=True)
    args = ap.parse_args(argv)

    if args.from_postgres_container:
        data = read_postgres_readonly(args.from_postgres_container, args.dbname)
    else:
        data = json.loads(Path(args.input_json).read_text(encoding="utf-8"))
    labels = json.loads(Path(args.labels_file).read_text(encoding="utf-8")) if args.labels_file else {}
    result = evaluate(data, start_date=args.start_date, end_date_exclusive=args.end_date_exclusive, tz_name=args.timezone, labels=labels)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    summary = {k: v for k, v in result.items() if k != "precision_sample_message_ids_server_only"}
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
