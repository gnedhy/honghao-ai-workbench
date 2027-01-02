"""应用页上「AI成果共享」那张卡片要的：和本人有关的一件事，以及各中心、部门、个人的提报数。

业务说明见 docs/business/AI成果共享.md。
"""
from __future__ import annotations

from collections import Counter
from typing import Any

from api import airesults


def place(path: str, department: str) -> tuple[str, str]:
    """提报里记的部门路径归到（中心，部门）。线下导入的路径可能不带公司名，和 _center_groups 同一套归法。"""
    parts = [part.strip() for part in path.split(" / ") if part.strip()]
    if len(parts) > 1 and parts[0] not in airesults.FUNCTION_DEPARTMENTS and not parts[0].endswith("中心"):
        parts = parts[1:]
    top = parts[0] if parts else department
    if top in airesults.FUNCTION_DEPARTMENTS:
        return airesults.FUNCTION_CENTER, top
    return top, parts[1] if len(parts) > 1 else department or top


def ranks(rows: list[dict[str, Any]], viewer: dict[str, Any], home: tuple[str, str], wide: bool) -> list[dict[str, Any]]:
    """能看的几个范围，每个范围里从多到少。

    同事看得到全公司各中心、自己中心的各部门、自己部门里提报过的人；评审人、管理员和终审人能看每个中心。
    """
    placed = [(*place(row["owner_department_path"], row["owner_department"]), row) for row in rows]
    center, department = home

    def scope(key: str, by: str, chosen: list[tuple[str, bool]]) -> dict[str, Any]:
        mine = {name for name, own in chosen if own}
        return {"id": key, "by": by, "total": len(chosen),
                "rows": [{"name": name, "n": n, "mine": name in mine} for name, n in sorted(Counter(name for name, _ in chosen).items(), key=lambda item: (-item[1], item[0]))]}

    company = scope("", "center", [(top, top == center) for top, _, _ in placed if top and top not in airesults.UNGROUPED_DEPARTMENTS])
    found = [{**company, "total": len(rows)}]
    centers = sorted({top for top, _, _ in placed if top and top not in airesults.UNGROUPED_DEPARTMENTS} | ({center} if center else set())) if wide else [center]
    for name in centers:
        if name and name not in airesults.UNGROUPED_DEPARTMENTS:
            found.append(scope(name, "department", [(unit, name == center and unit == department) for top, unit, _ in placed if top == name]))
    if department and department != center:
        people = [row for top, unit, row in placed if (top, unit) == home]
        found.append({**scope(department, "person", [(row.get("lead_name") or row["owner_name"], row["owner_user_id"] == viewer["id"]) for row in people]), "center": center})
    return found


def card(db, store: airesults.AiResultsStore, user: dict[str, Any], level: int, periods: list[dict[str, Any]], current: dict[str, Any] | None,
         rows: list[dict[str, Any]]) -> dict[str, Any]:
    """rows 是各期已提交的提报，periods 新的在前。没公布的期次只数提报，不带任何评审结果。"""
    result: dict[str, Any] = {"lacking": 0, "review": None, "final": None, "won": None, "counted": None, "scopes": []}
    if current is None:
        return result
    me = user.get("wecom_userid") or ""
    if level >= 3 and current["stage"] == "collecting":
        result["lacking"] = sum(1 for submission in store._submissions(db, "s.period_id=%s", (current["id"],)) if airesults._lacking(submission))
    # 新一期开放以后，上一期可能还在评审：要审的、要确认的按正在评审的那期算。
    judging = next((period for period in periods if period["stage"] == "reviewing"), None)
    if judging and judging["locked_at"]:
        waiting = me and db.execute("SELECT 1 FROM airesults_final_reviews WHERE period_id=%s AND userid=%s AND confirmed_at IS NULL", (judging["id"], me)).fetchone()
        result["final"] = judging["id"] if waiting else None
    elif judging and level >= 3 and db.execute("SELECT 1 FROM airesults_period_reviewers WHERE period_id=%s AND user_id=%s", (judging["id"], user["id"])).fetchone():
        done = db.execute("SELECT count(*) FROM airesults_review_records r JOIN airesults_submissions s ON s.id=r.submission_id "
                          "WHERE s.period_id=%s AND s.status='submitted' AND r.reviewer_id=%s AND r.reviewed_at IS NOT NULL", (judging["id"], user["id"])).fetchone()[0]
        result["review"] = {"total": sum(1 for row in rows if row["period_id"] == judging["id"]), "done": done}
    if current["stage"] == "published":
        mine = min((row for row in rows if row["period_id"] == current["id"] and row["tier"] and row["owner_user_id"] == user["id"]), key=lambda row: row["tier"], default=None)
        result["won"] = {"id": mine["id"], "name": mine["name"], "tier": mine["tier"]} if mine else None
    # 本期还没人提报时先看最近有提报的那一期。
    filled = {row["period_id"] for row in rows}
    counted = next((period for period in periods if period["id"] in filled and period["id"] <= current["id"]), None)
    if counted is None:
        return result
    published = counted["stage"] == "published"
    _, department, path, _ = store._owner(db, user)
    wide = level >= 3 or bool(me and db.execute("SELECT 1 FROM airesults_final_reviewers WHERE userid=%s", (me,)).fetchone())
    return {**result, "counted": {"id": counted["id"], "published": published},
            "scopes": ranks([row for row in rows if row["period_id"] == counted["id"] and (row["tier"] or not published)], user,
                            place(path, department) if path or department else ("", ""), wide)}
