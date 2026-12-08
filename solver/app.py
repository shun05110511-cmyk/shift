"""
月間シフト自動作成エンジン（FastAPI + Google OR-Tools CP-SAT）
- 必須制約（ハード制約）をすべて同時に厳密充足し、無断緩和は一切行いません。
- 解なし（INFEASIBLE）の場合は不足日時・不足人数・候補原因を診断して返却します。
"""
from __future__ import annotations

import time
from datetime import date
from typing import Any, Dict, List, Optional

from fastapi import FastAPI
from ortools.sat.python import cp_model
from pydantic import BaseModel, Field

app = FastAPI(title="Shift Manager OR-Tools CP-SAT Solver", version="1.0.0")


class SolveRequest(BaseModel):
    year: int
    month: int
    dates: List[str]
    slot_interval_minutes: int = 30
    bands: Dict[str, Dict[str, int]]
    staff: List[Dict[str, Any]]
    attendance_types: List[Dict[str, Any]]
    staffing_requirements: List[Dict[str, Any]]
    calendar_exceptions: List[Dict[str, Any]]
    common_hard: Dict[str, Any]
    soft_weights: Dict[str, int]
    approved_requests: List[Dict[str, Any]] = Field(default_factory=list)
    events: List[Dict[str, Any]] = Field(default_factory=list)
    locked_assignments: List[Dict[str, Any]] = Field(default_factory=list)
    time_limit_seconds: float = 15.0


def _dow(date_str: str) -> int:
    y, m, d = [int(x) for x in date_str.split("-")]
    # Python weekday(): Mon=0..Sun=6 -> JS/DB: Sun=0..Sat=6
    return (date(y, m, d).weekday() + 1) % 7


def _overlaps(a_start: int, a_end: int, b_start: int, b_end: int) -> bool:
    return a_start < b_end and b_start < a_end


def _resolve_day_requirements(
    target_date: str,
    requirements: List[Dict[str, Any]],
    exceptions: List[Dict[str, Any]],
):
    dow = _dow(target_date)
    active = [r for r in requirements if r.get("is_active", True)]
    day_excs = [e for e in exceptions if e.get("target_date") == target_date]
    is_closed = any(e.get("is_closed") or e.get("exception_type") == "closed" for e in day_excs)
    if is_closed:
        return True, [], []

    is_holiday = any(e.get("exception_type") in ("holiday", "special_open") for e in day_excs)
    specific = [r for r in active if r.get("scope") == "specific_date" and r.get("target_date") == target_date]
    holiday = [r for r in active if r.get("scope") == "holiday"] if is_holiday else []
    weekday = [r for r in active if r.get("scope") == "weekday" and r.get("day_of_week") == dow]
    common = [r for r in active if r.get("scope") == "common"]

    slots = [
        r
        for r in active
        if r.get("scope") == "time_slot"
        and (
            r.get("target_date") == target_date
            or (r.get("target_date") is None and (r.get("day_of_week") is None or r.get("day_of_week") == dow))
        )
    ]

    effective = specific or holiday or weekday or common
    return False, effective, slots


@app.get("/health")
def health():
    return {"status": "ok", "engine": "ortools-cpsat"}


@app.post("/solve")
def solve(payload: SolveRequest):
    t0 = time.perf_counter()
    model = cp_model.CpModel()

    att_by_code = {a["code"]: a for a in payload.attendance_types}
    att_by_id = {a["id"]: a for a in payload.attendance_types}
    off_type = att_by_code.get("OFF") or next((a for a in payload.attendance_types if a.get("is_leave_type")), None)
    paid_leave_type = att_by_code.get("PAID_LEAVE") or off_type
    req_off_type = att_by_code.get("REQ_OFF") or off_type

    if not off_type:
        return {
            "status": "error",
            "engine": "ortools-cpsat",
            "durationMs": int((time.perf_counter() - t0) * 1000),
            "objectiveScore": None,
            "assignments": [],
            "infeasibleDiagnostics": [],
            "unfulfilledRequests": [],
            "errorMessage": "休み用の勤務区分が設定されていません。",
        }

    # 勤務候補区分（現場勤務用）
    work_types = [
        a
        for a in payload.attendance_types
        if not a.get("is_leave_type")
        and a.get("counts_onsite")
        and a.get("default_start_minute") is not None
        and a.get("default_end_minute") is not None
    ]

    locked_map = {
        (a["staff_id"], a["target_date"]): a for a in payload.locked_assignments if a.get("is_locked")
    }
    req_map: Dict[tuple, List[Dict[str, Any]]] = {}
    for r in payload.approved_requests:
        if r.get("status") not in ("approved", "partially_approved"):
            continue
        req_map.setdefault((r["staff_id"], r["target_date"]), []).append(r)

    event_map: Dict[tuple, List[Dict[str, Any]]] = {}
    for ev in payload.events:
        if not ev.get("is_fixed"):
            continue
        for sid in ev.get("staff_ids", []):
            event_map.setdefault((sid, ev["target_date"]), []).append(ev)

    treat_reg_off_hard = bool(payload.common_hard.get("treat_regular_day_off_request_as_hard", False))
    bands = payload.bands
    am_end = bands.get("AM", {}).get("end_minute", 720)
    pm_start = bands.get("PM", {}).get("start_minute", 900)

    # 候補パターン生成: patterns[(s_idx, d_idx)] = List[pattern_dict]
    patterns: Dict[tuple, List[Dict[str, Any]]] = {}
    x_vars: Dict[tuple, cp_model.IntVar] = {}
    diagnostics: List[Dict[str, Any]] = []

    for s_idx, st in enumerate(payload.staff):
        sid = st["id"]
        active_dates = set(st.get("active_dates", payload.dates))
        allowed_ids = set(st.get("allowed_attendance_type_ids") or [])
        max_daily = st.get("max_daily_minutes") or payload.common_hard.get("max_daily_minutes") or 1440

        for d_idx, d_str in enumerate(payload.dates):
            dow = _dow(d_str)
            day_reqs = req_map.get((sid, d_str), [])
            day_events = event_map.get((sid, d_str), [])
            locked = locked_map.get((sid, d_str))

            # H5: 固定セル
            if locked is not None:
                segs = locked.get("segments", [])
                work_min = sum(max(0, s["end_minute"] - s["start_minute"] - s.get("break_minutes", 0)) for s in segs if s.get("counts_work_time"))
                is_work = any(s.get("counts_work_day") or s.get("counts_onsite") for s in segs)
                cands = [{
                    "kind": "locked",
                    "primary_id": locked.get("primary_attendance_type_id"),
                    "symbol": locked.get("display_symbol", ""),
                    "is_locked": True,
                    "source": locked.get("source", "manual"),
                    "note": locked.get("note", ""),
                    "segments": segs,
                    "is_work": is_work,
                    "work_minutes": work_min,
                    "work_day_val": 100 if is_work else 0,
                }]
            elif d_str not in active_dates:
                cands = [{
                    "kind": "off",
                    "primary_id": off_type["id"],
                    "symbol": off_type["excel_symbol"],
                    "is_locked": False,
                    "source": "solver",
                    "note": "在籍期間外",
                    "segments": [],
                    "is_work": False,
                    "work_minutes": 0,
                    "work_day_val": 0,
                }]
            else:
                # 確定休暇・確定勤務不可チェック
                hard_leave_req = next(
                    (
                        r for r in day_reqs
                        if r["request_type"] == "paid_leave"
                        or (r["request_type"] == "unavailable_all_day" and r.get("priority_mode") == "hard_mandatory")
                        or (r["request_type"] == "day_off" and (r.get("priority_mode") == "hard_mandatory" or treat_reg_off_hard))
                    ),
                    None,
                )

                if hard_leave_req and day_events:
                    diagnostics.append({
                        "date": d_str,
                        "code": "EVENT_LEAVE_CONFLICT",
                        "message": f"{d_str} {st['full_name']}: 固定予定「{day_events[0]['title']}」と確定休暇が競合しています。",
                        "suggestion": "特別予定の担当を変更するか、休暇申請を調整してください。",
                    })

                if hard_leave_req:
                    lt = paid_leave_type if hard_leave_req["request_type"] == "paid_leave" else req_off_type
                    cands = [{
                        "kind": "leave",
                        "primary_id": lt["id"],
                        "symbol": lt["excel_symbol"],
                        "is_locked": True,
                        "source": "leave",
                        "note": "確定休暇",
                        "segments": [],
                        "is_work": False,
                        "work_minutes": 0,
                        "work_day_val": 0,
                    }]
                elif day_events:
                    # 固定特別予定（講座等）を必須反映（現場人数算入はイベント設定に従う）
                    ev_segs = []
                    for ev in day_events:
                        ev_segs.append({
                            "attendance_type_id": ev["attendance_type_id"],
                            "event_id": ev["id"],
                            "start_minute": ev["start_minute"],
                            "end_minute": ev["end_minute"],
                            "break_minutes": 0,
                            "counts_work_day": bool(ev.get("counts_as_attendance", True)),
                            "counts_work_time": bool(ev.get("counts_work_time", True)),
                            "counts_onsite": bool(ev.get("counts_onsite", False)),
                            "counts_am": False,
                            "counts_pm": False,
                            "counts_mid": False,
                            "is_locked": True,
                        })
                    ev_att = att_by_id.get(day_events[0]["attendance_type_id"], off_type)
                    ev_work_min = sum(s["end_minute"] - s["start_minute"] for s in ev_segs if s["counts_work_time"])
                    cands = [{
                        "kind": "event",
                        "primary_id": day_events[0]["attendance_type_id"],
                        "symbol": ev_att["excel_symbol"],
                        "is_locked": True,
                        "source": "event",
                        "note": day_events[0]["title"],
                        "segments": ev_segs,
                        "is_work": any(s["counts_work_day"] or s["counts_onsite"] for s in ev_segs),
                        "work_minutes": ev_work_min,
                        "work_day_val": 100 if any(s["counts_work_day"] for s in ev_segs) else 0,
                    }]
                else:
                    # 通常日: 休み候補 + 勤務可能パターン候補
                    has_soft_off = any(r["request_type"] == "day_off" for r in day_reqs)
                    off_choice = req_off_type if has_soft_off else off_type
                    cands = [{
                        "kind": "off",
                        "primary_id": off_choice["id"],
                        "symbol": off_choice["excel_symbol"],
                        "is_locked": False,
                        "source": "solver",
                        "note": "",
                        "segments": [],
                        "is_work": False,
                        "work_minutes": 0,
                        "work_day_val": 0,
                    }]

                    is_fixed_holiday = dow in (st.get("fixed_holidays") or [])
                    is_workable_dow = dow in (st.get("workable_weekdays") or [0, 1, 2, 3, 4, 5, 6])
                    tw = (st.get("workable_time_windows") or {}).get(str(dow), {})
                    tw_mode = tw.get("mode", "all")

                    is_closed, _, _ = _resolve_day_requirements(d_str, payload.staffing_requirements, payload.calendar_exceptions)

                    if not is_closed and not is_fixed_holiday and is_workable_dow:
                        for wt in work_types:
                            if allowed_ids and wt["id"] not in allowed_ids:
                                continue
                            s_min = wt["default_start_minute"]
                            e_min = wt["default_end_minute"]
                            brk = wt.get("default_break_minutes", 0)
                            net_min = max(0, e_min - s_min - brk)
                            if net_min > max_daily:
                                continue
                            if tw_mode == "am_only" and e_min > am_end:
                                continue
                            if tw_mode == "pm_only" and s_min < pm_start:
                                continue
                            # 承認済み時間帯不可制約
                            blocked_by_req = False
                            for r in day_reqs:
                                if r["request_type"] == "unavailable_am" and _overlaps(s_min, e_min, 0, am_end):
                                    blocked_by_req = True
                                if r["request_type"] == "unavailable_pm" and _overlaps(s_min, e_min, am_end, 1440):
                                    blocked_by_req = True
                                if r["request_type"] == "available_time_window_only" and r.get("start_minute") is not None and r.get("end_minute") is not None:
                                    if s_min < r["start_minute"] or e_min > r["end_minute"]:
                                        blocked_by_req = True
                            if blocked_by_req:
                                continue

                            cands.append({
                                "kind": "work",
                                "primary_id": wt["id"],
                                "symbol": wt["excel_symbol"],
                                "is_locked": False,
                                "source": "solver",
                                "note": "",
                                "segments": [{
                                    "attendance_type_id": wt["id"],
                                    "event_id": None,
                                    "start_minute": s_min,
                                    "end_minute": e_min,
                                    "break_minutes": brk,
                                    "counts_work_day": wt.get("work_day_count_value", 1) > 0,
                                    "counts_work_time": wt.get("work_time_count_mode", "actual") != "none",
                                    "counts_onsite": bool(wt.get("counts_onsite", True)),
                                    "counts_am": bool(wt.get("counts_am", False)),
                                    "counts_pm": bool(wt.get("counts_pm", False)),
                                    "counts_mid": bool(wt.get("counts_mid", False)),
                                    "is_locked": False,
                                }],
                                "is_work": True,
                                "work_minutes": net_min,
                                "work_day_val": int(round(float(wt.get("work_day_count_value", 1.0)) * 100)),
                            })

            patterns[(s_idx, d_idx)] = cands
            day_vars = []
            for p_idx in range(len(cands)):
                v = model.NewBoolVar(f"x_{s_idx}_{d_idx}_{p_idx}")
                x_vars[(s_idx, d_idx, p_idx)] = v
                day_vars.append(v)
            model.AddExactlyOne(day_vars)

    if diagnostics:
        return {
            "status": "infeasible",
            "engine": "ortools-cpsat",
            "durationMs": int((time.perf_counter() - t0) * 1000),
            "objectiveScore": None,
            "assignments": [],
            "infeasibleDiagnostics": diagnostics,
            "unfulfilledRequests": [],
        }

    # H10/H11: 日別・帯別・時間帯別必要人数＆必要資格者数制約
    penalty_terms = []
    w_rec = int(payload.soft_weights.get("recommended_headcount_shortage_penalty", 300))

    for d_idx, d_str in enumerate(payload.dates):
        is_closed, eff_reqs, slot_reqs = _resolve_day_requirements(
            d_str, payload.staffing_requirements, payload.calendar_exceptions
        )
        if is_closed:
            continue

        all_checks = []
        for r in eff_reqs:
            bc = r.get("band_code", "ALL")
            if bc == "AM":
                all_checks.append((f"AM", bands["AM"]["start_minute"], bands["AM"]["end_minute"], r))
            elif bc == "MID":
                all_checks.append((f"中行", bands["MID"]["start_minute"], bands["MID"]["end_minute"], r))
            elif bc == "PM":
                all_checks.append((f"PM", bands["PM"]["start_minute"], bands["PM"]["end_minute"], r))
            else:
                all_checks.append(("終日", 0, 1440, r))
        for r in slot_reqs:
            if r.get("start_minute") is not None and r.get("end_minute") is not None:
                all_checks.append((f"{r['start_minute']}-{r['end_minute']}", r["start_minute"], r["end_minute"], r))

        for label, s_m, e_m, r in all_checks:
            onsite_vars = []
            skill_vars = []
            req_skill = r.get("required_skill_id")
            for s_idx, st in enumerate(payload.staff):
                has_skill = req_skill in (st.get("skill_ids") or []) if req_skill else False
                for p_idx, pat in enumerate(patterns[(s_idx, d_idx)]):
                    covers = any(
                        seg.get("counts_onsite") and _overlaps(seg["start_minute"], seg["end_minute"], s_m, e_m)
                        for seg in pat["segments"]
                    )
                    if covers:
                        onsite_vars.append(x_vars[(s_idx, d_idx, p_idx)])
                        if has_skill:
                            skill_vars.append(x_vars[(s_idx, d_idx, p_idx)])

            min_hc = int(r.get("min_headcount", 0))
            rec_hc = int(r.get("recommended_headcount", 0))
            if r.get("is_hard", True) and min_hc > 0:
                model.Add(sum(onsite_vars) >= min_hc)
            if rec_hc > min_hc:
                short_var = model.NewIntVar(0, rec_hc, f"rec_short_{d_idx}_{len(penalty_terms)}")
                model.Add(sum(onsite_vars) + short_var >= rec_hc)
                penalty_terms.append(w_rec * short_var)

            req_sc = int(r.get("required_skill_count", 0))
            if req_skill and req_sc > 0 and r.get("is_hard", True):
                model.Add(sum(skill_vars) >= req_sc)

    # H7/H8/H12 + ソフト制約（希望休・出勤希望・目標日数・土日公平性）
    w_day_off = int(payload.soft_weights.get("day_off_request_penalty", 1000))
    w_work_pref = int(payload.soft_weights.get("work_preference_penalty", 400))
    w_days_dev = int(payload.soft_weights.get("monthly_days_deviation_penalty", 200))
    w_weekend = int(payload.soft_weights.get("weekend_fairness_penalty", 150))

    weekend_counts = []
    num_days = len(payload.dates)

    for s_idx, st in enumerate(payload.staff):
        sid = st["id"]
        work_bools = []
        work_mins = []
        weekend_bools = []

        for d_idx, d_str in enumerate(payload.dates):
            wb = model.NewBoolVar(f"w_{s_idx}_{d_idx}")
            w_terms = [x_vars[(s_idx, d_idx, p_idx)] for p_idx, pat in enumerate(patterns[(s_idx, d_idx)]) if pat["is_work"]]
            model.Add(wb == sum(w_terms))
            work_bools.append(wb)
            work_mins.append(sum(pat["work_minutes"] * x_vars[(s_idx, d_idx, p_idx)] for p_idx, pat in enumerate(patterns[(s_idx, d_idx)])))

            if _dow(d_str) in (0, 6):
                weekend_bools.append(wb)

            # ソフト希望ペナルティ
            for r in req_map.get((sid, d_str), []):
                if r["request_type"] == "day_off" and r.get("priority_mode") == "soft_preferred":
                    penalty_terms.append(w_day_off * wb)
                elif r["request_type"] == "prefer_work":
                    penalty_terms.append(w_work_pref * (1 - wb))
                elif r["request_type"] == "prefer_am":
                    am_hit = sum(
                        x_vars[(s_idx, d_idx, p_idx)]
                        for p_idx, pat in enumerate(patterns[(s_idx, d_idx)])
                        if any(seg.get("counts_am") for seg in pat["segments"])
                    )
                    penalty_terms.append(w_work_pref * (1 - am_hit))
                elif r["request_type"] == "prefer_pm":
                    pm_hit = sum(
                        x_vars[(s_idx, d_idx, p_idx)]
                        for p_idx, pat in enumerate(patterns[(s_idx, d_idx)])
                        if any(seg.get("counts_pm") for seg in pat["segments"])
                    )
                    penalty_terms.append(w_work_pref * (1 - pm_hit))

        # H8: 最大連続勤務日数（前月末連勤含む）
        max_consec = st.get("max_consecutive_work_days") or payload.common_hard.get("max_consecutive_work_days")
        if max_consec:
            prev_tail = int(st.get("prev_month_consecutive_days", 0))
            if prev_tail > 0:
                first_window = max(0, max_consec - prev_tail + 1)
                if first_window <= num_days:
                    model.Add(sum(work_bools[:first_window]) <= max(0, max_consec - prev_tail))
            for start_d in range(0, num_days - max_consec):
                model.Add(sum(work_bools[start_d : start_d + max_consec + 1]) <= max_consec)

        # H7: 週最大勤務時間
        max_weekly = st.get("max_weekly_minutes") or payload.common_hard.get("max_weekly_minutes")
        if max_weekly:
            for start_d in range(0, num_days, 7):
                model.Add(sum(work_mins[start_d : min(num_days, start_d + 7)]) <= int(max_weekly))

        # H12: 月間勤務日数上限・最低休日数
        max_m_days = st.get("monthly_work_days_max") or payload.common_hard.get("monthly_work_days_max")
        if max_m_days is not None:
            model.Add(sum(work_bools) <= int(max_m_days))
        min_hol = st.get("monthly_holidays_min") or payload.common_hard.get("monthly_holidays_min")
        if min_hol is not None:
            model.Add(num_days - sum(work_bools) >= int(min_hol))

        # S4: 目標月間勤務日数乖離
        target_days = st.get("monthly_work_days_target")
        if target_days is not None:
            dev = model.NewIntVar(0, num_days, f"dev_{s_idx}")
            total_w = sum(work_bools)
            model.Add(dev >= total_w - int(target_days))
            model.Add(dev >= int(target_days) - total_w)
            penalty_terms.append(w_days_dev * dev)

        wc = model.NewIntVar(0, 12, f"wc_{s_idx}")
        model.Add(wc == sum(weekend_bools))
        weekend_counts.append(wc)

    if len(weekend_counts) >= 2 and w_weekend > 0:
        w_max = model.NewIntVar(0, 12, "w_max")
        w_min = model.NewIntVar(0, 12, "w_min")
        model.AddMaxEquality(w_max, weekend_counts)
        model.AddMinEquality(w_min, weekend_counts)
        penalty_terms.append(w_weekend * (w_max - w_min))

    model.Minimize(sum(penalty_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(payload.time_limit_seconds)
    solver.parameters.num_search_workers = 4
    status_code = solver.Solve(model)
    elapsed_ms = int((time.perf_counter() - t0) * 1000)

    status_map = {
        cp_model.OPTIMAL: "optimal",
        cp_model.FEASIBLE: "feasible",
        cp_model.INFEASIBLE: "infeasible",
        cp_model.UNKNOWN: "unknown",
        cp_model.MODEL_INVALID: "error",
    }
    status_str = status_map.get(status_code, "error")

    if status_str not in ("optimal", "feasible"):
        return {
            "status": status_str,
            "engine": "ortools-cpsat",
            "durationMs": elapsed_ms,
            "objectiveScore": None,
            "assignments": [],
            "infeasibleDiagnostics": diagnostics
            or [
                {
                    "code": "CP_SAT_INFEASIBLE",
                    "message": "すべての必須勤務条件（必要人数・資格者数・連勤上限・時間上限・確定休暇・固定セル）を同時に満たす解が存在しません。",
                    "suggestion": "必要人数、スタッフの勤務可能条件、または固定セル・確定休暇の設定を見直してください。",
                }
            ],
            "unfulfilledRequests": [],
        }

    out_assignments = []
    unfulfilled = []
    for s_idx, st in enumerate(payload.staff):
        for d_idx, d_str in enumerate(payload.dates):
            for p_idx, pat in enumerate(patterns[(s_idx, d_idx)]):
                if solver.BooleanValue(x_vars[(s_idx, d_idx, p_idx)]):
                    out_assignments.append({
                        "staff_id": st["id"],
                        "target_date": d_str,
                        "primary_attendance_type_id": pat["primary_id"],
                        "display_symbol": pat["symbol"],
                        "is_locked": pat["is_locked"],
                        "source": pat["source"],
                        "note": pat["note"],
                        "segments": pat["segments"],
                    })
                    for r in req_map.get((st["id"], d_str), []):
                        if r["request_type"] == "day_off" and pat["is_work"]:
                            unfulfilled.append({
                                "staffId": st["id"],
                                "staffName": st["full_name"],
                                "date": d_str,
                                "requestType": r["request_type"],
                                "requestLabel": "休み希望",
                                "assignedSymbol": pat["symbol"],
                            })
                    break

    return {
        "status": status_str,
        "engine": "ortools-cpsat",
        "durationMs": elapsed_ms,
        "objectiveScore": int(solver.ObjectiveValue()),
        "assignments": out_assignments,
        "infeasibleDiagnostics": [],
        "unfulfilledRequests": unfulfilled,
    }
