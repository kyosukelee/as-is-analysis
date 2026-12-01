"""API の処理本体。権限の判定はここで行う。

役割:
  consultant … 所属を持つ顧客企業のすべてを扱う。顧客企業の作成もできる(Cognito の consultants グループ)
  owner      … 自社のすべてを扱う。担当者を招待できる
  staff      … 自分が担当者の業務だけを扱う(同じ部門の他の人の業務も見えない)
"""
import uuid
from datetime import datetime, timezone

import logging
import re

from . import ai, identity, validation as v
from .auth import CurrentUser
from .config import Settings
from .errors import BadGateway, BadRequest, Conflict, Forbidden, NotFound, ServiceUnavailable
from .repository import MembershipLookup, OrgRepository
from .tenancy import lookup_table, tenant_table

MANAGERS = ("consultant", "owner")
NOTE_MIN, NOTE_MAX = 20, 8000
MAX_DRAFTS = 50
logger = logging.getLogger(__name__)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _new_id() -> str:
    return uuid.uuid4().hex[:12]


class OrgContext:
    """1つの顧客企業の中での、ログイン中の利用者の立場。"""

    def __init__(self, repo: OrgRepository, user: CurrentUser, member: dict):
        self.repo = repo
        self.user = user
        self.member = member

    @property
    def role(self) -> str:
        return self.member["role"]

    @property
    def is_manager(self) -> bool:
        return self.role in MANAGERS

    def require(self, *roles: str) -> None:
        if self.role not in roles:
            raise Forbidden()


def org_context(settings: Settings, user: CurrentUser, org_id: str) -> OrgContext:
    repo = OrgRepository(tenant_table(settings, org_id), org_id)
    member = repo.get_member(user.user_id)
    if not member:
        # 他社の企業IDを指定された場合も、存在を明かさないため 404 にする
        raise NotFound("顧客企業が見つかりません。")
    return OrgContext(repo, user, member)


# 利用者 -------------------------------------------------------------------
def me(settings: Settings, user: CurrentUser) -> dict:
    memberships = MembershipLookup(lookup_table(settings)).list_for_user(user.user_id)
    return {
        "user": {"id": user.user_id, "email": user.email, "isConsultant": user.is_consultant},
        "memberships": sorted(memberships, key=lambda m: m["orgName"]),
    }


# 顧客企業 -----------------------------------------------------------------
def _org_view(org: dict, ctx_role: str | None = None) -> dict:
    view = {
        "id": org["id"],
        "name": org["name"],
        "hourlyRate": org.get("hourly_rate", 2000),
        "thresholdHours": org.get("threshold_hours", 4),
        "thresholdDifficulty": org.get("threshold_difficulty", 2.5),
        "createdAt": org.get("created_at"),
    }
    if ctx_role:
        view["myRole"] = ctx_role
    return view


def create_org(settings: Settings, user: CurrentUser, body: dict) -> dict:
    if not user.is_consultant:
        raise Forbidden("顧客企業を作成できるのはコンサルタントだけです。")
    name = v.text(body, "name")
    org_id = _new_id()
    repo = OrgRepository(tenant_table(settings, org_id), org_id)
    org = {
        "id": org_id,
        "name": name,
        "hourly_rate": 2000,
        "threshold_hours": 4,
        "threshold_difficulty": 2.5,
        "created_at": _now(),
        "created_by": user.user_id,
    }
    repo.put_org(org)
    repo.put_member(
        {
            "user_id": user.user_id,
            "email": user.email,
            "name": v.text(body, "consultantName", required=False) or user.email,
            "role": "consultant",
            "department_id": None,
            "joined_at": _now(),
        },
        org_name=name,
    )
    for i, dept_name in enumerate(v.DEFAULT_DEPARTMENTS):
        repo.put_department({"id": _new_id(), "name": dept_name, "sort_order": i})
    return _org_view(org, "consultant")


def get_org(ctx: OrgContext) -> dict:
    org = ctx.repo.get_org()
    if not org:
        raise NotFound("顧客企業が見つかりません。")
    return _org_view(org, ctx.role)


def update_org(ctx: OrgContext, body: dict) -> dict:
    ctx.require("consultant")
    changes = {}
    if "name" in body:
        changes["name"] = v.text(body, "name")
    if "hourlyRate" in body:
        changes["hourly_rate"] = v.number(body, "hourlyRate", lo=0, hi=100000, integer=True)
    if "thresholdHours" in body:
        changes["threshold_hours"] = v.number(body, "thresholdHours", lo=0.5, hi=200)
    if "thresholdDifficulty" in body:
        changes["threshold_difficulty"] = v.number(body, "thresholdDifficulty", lo=1, hi=5)
    return _org_view(ctx.repo.update_org(changes), ctx.role)


# 部門 ---------------------------------------------------------------------
def list_departments(ctx: OrgContext) -> list[dict]:
    return [{"id": d["id"], "name": d["name"], "sortOrder": d.get("sort_order", 0)} for d in ctx.repo.list_departments()]


def create_department(ctx: OrgContext, body: dict) -> dict:
    ctx.require(*MANAGERS)
    name = v.text(body, "name", max_len=40)
    existing = ctx.repo.list_departments()
    if any(d["name"] == name for d in existing):
        raise Conflict("同じ名前の部門があります。")
    dept = {"id": _new_id(), "name": name, "sort_order": len(existing)}
    ctx.repo.put_department(dept)
    return {"id": dept["id"], "name": name, "sortOrder": dept["sort_order"]}


# 所属・招待 ---------------------------------------------------------------
def _member_view(m: dict) -> dict:
    return {
        "userId": m["user_id"],
        "email": m.get("email", ""),
        "name": m.get("name", ""),
        "role": m["role"],
        "departmentId": m.get("department_id"),
        "joinedAt": m.get("joined_at"),
    }


def list_members(ctx: OrgContext) -> list[dict]:
    ctx.require(*MANAGERS)
    members = [_member_view(m) for m in ctx.repo.list_members()]
    order = {r: i for i, r in enumerate(v.ROLES)}
    return sorted(members, key=lambda m: (order[m["role"]], m["name"]))


def invite_member(settings: Settings, ctx: OrgContext, body: dict) -> dict:
    ctx.require(*MANAGERS)
    email = v.email(body)
    name = v.text(body, "name", max_len=40)
    allowed = ["owner", "staff"] if ctx.role == "consultant" else ["staff"]
    role = v.choice(body, "role", allowed)
    dept_id = body.get("departmentId")
    if dept_id and dept_id not in {d["id"] for d in ctx.repo.list_departments()}:
        raise BadRequest("部門が見つかりません。")

    user_id = identity.ensure_user(settings, email, name)
    if ctx.repo.get_member(user_id):
        raise Conflict("この利用者はすでに登録されています。")
    org = ctx.repo.get_org()
    member = {
        "user_id": user_id,
        "email": email,
        "name": name,
        "role": role,
        "department_id": dept_id,
        "joined_at": _now(),
        "invited_by": ctx.user.user_id,
    }
    ctx.repo.put_member(member, org_name=org["name"])
    return {"member": _member_view(member), "loginUrl": settings.app_url}


# 業務 ---------------------------------------------------------------------
def _task_view(t: dict) -> dict:
    return {
        "id": t["id"],
        "name": t["name"],
        "departmentId": t.get("department_id"),
        "assigneeId": t.get("assignee_id"),
        "frequency": t["frequency"],
        "minutesPerTime": t["minutes_per_time"],
        "monthlyMinutes": v.monthly_minutes(t),
        "tools": t.get("tools", []),
        "painTags": t.get("pain_tags", []),
        "memo": t.get("memo") or "",
        "source": t.get("source", "manual"),
        "status": t.get("status", "confirmed"),
        "estimatedFields": t.get("estimated_fields", []),
        "createdAt": t.get("created_at"),
        "updatedAt": t.get("updated_at"),
    }


def _read_task_fields(body: dict, *, partial: bool) -> dict:
    fields = {}

    def has(key):
        return not partial or key in body

    if has("name"):
        fields["name"] = v.text(body, "name")
    if has("frequency"):
        fields["frequency"] = v.choice(body, "frequency", list(v.FREQUENCIES))
    if has("minutesPerTime"):
        fields["minutes_per_time"] = v.number(body, "minutesPerTime", lo=5, hi=2400, integer=True)
    if has("tools"):
        fields["tools"] = v.choices(body, "tools", v.TOOLS)
    if has("painTags"):
        fields["pain_tags"] = v.choices(body, "painTags", v.PAIN_TAGS)
    if has("memo"):
        fields["memo"] = v.text(body, "memo", required=False, max_len=1000)
    if has("status"):
        fields["status"] = v.choice(body, "status", v.STATUSES, required=False, default="confirmed")
    if "departmentId" in body:
        fields["department_id"] = body.get("departmentId") or None
    return fields


def _check_department(ctx: OrgContext, dept_id):
    if dept_id and dept_id not in {d["id"] for d in ctx.repo.list_departments()}:
        raise BadRequest("部門が見つかりません。")


def _check_assignee(ctx: OrgContext, assignee_id):
    if assignee_id and not ctx.repo.get_member(assignee_id):
        raise BadRequest("担当者が見つかりません。")


def list_tasks(ctx: OrgContext, scope: str) -> list[dict]:
    if ctx.role == "staff" or scope == "mine":
        tasks = ctx.repo.list_tasks_for(ctx.user.user_id)
    else:
        tasks = ctx.repo.list_tasks()
    return sorted((_task_view(t) for t in tasks), key=lambda t: t["createdAt"] or "", reverse=True)


def _load_task(ctx: OrgContext, task_id: str) -> dict:
    task = ctx.repo.get_task(task_id)
    if not task or (not ctx.is_manager and task.get("assignee_id") != ctx.user.user_id):
        raise NotFound("業務が見つかりません。")
    return task


def get_task(ctx: OrgContext, task_id: str) -> dict:
    return _task_view(_load_task(ctx, task_id))


def create_task(ctx: OrgContext, body: dict) -> dict:
    fields = _read_task_fields(body, partial=False)
    if ctx.is_manager:
        assignee = body.get("assigneeId") or (ctx.user.user_id if ctx.role == "owner" else None)
        _check_assignee(ctx, assignee)
    else:
        assignee = ctx.user.user_id  # 担当者は自分の業務だけを登録できる
    if "department_id" not in fields:
        fields["department_id"] = ctx.member.get("department_id")
    _check_department(ctx, fields["department_id"])
    task = {
        "id": _new_id(),
        **fields,
        "assignee_id": assignee,
        "source": "manual",
        "estimated_fields": [],
        "created_at": _now(),
        "updated_at": _now(),
        "created_by": ctx.user.user_id,
    }
    ctx.repo.put_task(task)
    return _task_view(task)


def update_task(ctx: OrgContext, task_id: str, body: dict) -> dict:
    task = _load_task(ctx, task_id)
    fields = _read_task_fields(body, partial=True)
    if "department_id" in fields:
        _check_department(ctx, fields["department_id"])
    if "assigneeId" in body:
        if not ctx.is_manager:
            raise Forbidden("担当者は変更できません。")
        _check_assignee(ctx, body.get("assigneeId"))
        task["assignee_id"] = body.get("assigneeId") or None
    # 人が直した項目は「推定」の印を外す
    edited = {k for k in fields}
    task["estimated_fields"] = [f for f in task.get("estimated_fields", []) if f not in edited]
    task.update(fields)
    task["updated_at"] = _now()
    ctx.repo.put_task(task)
    return _task_view(task)


def delete_task(ctx: OrgContext, task_id: str) -> None:
    _load_task(ctx, task_id)
    ctx.repo.delete_task(task_id)


# 面談メモからの AI 下書き(第2段階) ----------------------------------------
def ai_status(settings: Settings) -> dict:
    """送信前の確認画面に出す、AI の送り先。"""
    ex = ai.extractor(settings)
    return {
        "enabled": ex is not None,
        "provider": ex.provider if ex else None,
        "model": ex.model if ex else None,
        "region": settings.region,
    }


def extract_from_interview(settings: Settings, ctx: OrgContext, body: dict) -> dict:
    ctx.require("consultant")
    note = v.text(body, "note", max_len=NOTE_MAX)
    if len(note) < NOTE_MIN:
        raise BadRequest(f"面談メモは{NOTE_MIN}文字以上で入力してください。")
    held_on = body.get("heldOn") or _now()[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(held_on)):
        raise BadRequest("面談日の形式が正しくありません。")
    ex = ai.extractor(settings)
    if ex is None:
        raise ServiceUnavailable()

    departments = ctx.repo.list_departments()
    members = [{"userId": m["user_id"], "name": m.get("name", ""), "role": m["role"]} for m in ctx.repo.list_members()]
    interview = {"id": _new_id(), "held_on": held_on, "body": note, "created_by": ctx.user.user_id, "created_at": _now()}
    ctx.repo.put_interview(interview)

    log = {
        "id": _new_id(),
        "sent_at": _now(),
        "interview_id": interview["id"],
        "provider": ex.provider,
        "model": ex.model,
        "chars": len(note),
        "sent_by": ctx.user.user_id,
        "kind": "extract",
    }
    try:
        raw = ex.extract(note, departments, members)
    except Exception:
        logger.exception("AI extraction failed")
        ctx.repo.put_ai_log({**log, "status": "failed", "items": 0})
        raise BadGateway()
    items = ai.sanitize_items(raw, departments, members)
    ctx.repo.put_ai_log({**log, "status": "ok", "items": len(items)})
    return {"interviewId": interview["id"], "provider": ex.provider, "model": ex.model, "items": items}


def create_ai_drafts(ctx: OrgContext, body: dict) -> list[dict]:
    """コンサルタントが確認した AI の結果を、担当者が確かめる「AI下書き」として登録する。"""
    ctx.require("consultant")
    interview_id = body.get("interviewId")
    if not interview_id or not ctx.repo.get_interview(str(interview_id)):
        raise BadRequest("面談メモが見つかりません。")
    items = body.get("items")
    if not isinstance(items, list) or not items:
        raise BadRequest("登録する業務を選んでください。")
    if len(items) > MAX_DRAFTS:
        raise BadRequest(f"一度に登録できるのは{MAX_DRAFTS}件までです。")

    prepared = []
    for item in items:
        if not isinstance(item, dict):
            raise BadRequest("業務の形式が正しくありません。")
        fields = _read_task_fields({**item, "status": "draft"}, partial=False)
        fields["department_id"] = item.get("departmentId") or None
        _check_department(ctx, fields["department_id"])
        assignee = item.get("assigneeId") or None
        _check_assignee(ctx, assignee)
        estimated = [f for f in item.get("estimatedFields") or [] if f in ("frequency", "minutes_per_time")]
        prepared.append((fields, assignee, estimated))

    created = []
    for fields, assignee, estimated in prepared:
        task = {
            "id": _new_id(),
            **fields,
            "status": "draft",
            "assignee_id": assignee,
            "source": "ai",
            "estimated_fields": estimated,
            "interview_id": interview_id,
            "created_at": _now(),
            "updated_at": _now(),
            "created_by": ctx.user.user_id,
        }
        ctx.repo.put_task(task)
        created.append(_task_view(task))
    return created


def list_ai_logs(ctx: OrgContext) -> list[dict]:
    ctx.require(*MANAGERS)
    return [
        {
            "sentAt": log["sent_at"],
            "provider": log.get("provider"),
            "model": log.get("model"),
            "chars": log.get("chars", 0),
            "items": log.get("items", 0),
            "status": log.get("status", "ok"),
            "kind": log.get("kind", "extract"),
        }
        for log in ctx.repo.list_ai_logs()
    ]


# 自動化の優先順位・効果試算・お客様の判断(第3段階) ----------------------------
# 区分・年間効果・おすすめ順は保存せず、画面で毎回計算する(設計書「計算ロジック」)。
MAX_COST = 100_000_000


def _candidate_view(c: dict) -> dict:
    return {
        "taskId": c["task_id"],
        "reduceHours": c.get("reduce_hours"),
        "difficulty": c.get("difficulty"),
        "proposal": c.get("proposal") or "",
        "cost": c.get("cost"),
        "source": c.get("source", "manual"),
        "assessedAt": c.get("assessed_at"),
        "decision": c.get("decision"),
        "decidedByName": c.get("decided_by_name"),
        "decidedByRole": c.get("decided_by_role"),
        "decidedAt": c.get("decided_at"),
    }


def list_candidates(ctx: OrgContext) -> list[dict]:
    """確定済みの業務すべてと、その評価・判断(未評価なら candidate は null)。"""
    ctx.require(*MANAGERS)
    cands = {c["task_id"]: c for c in ctx.repo.list_candidates()}
    tasks = [t for t in ctx.repo.list_tasks() if t.get("status", "confirmed") == "confirmed"]
    tasks.sort(key=lambda t: (t.get("created_at") or "", t["name"]))  # 同じ秒に作った業務も順番を固定する
    return [
        {"task": _task_view(t), "candidate": _candidate_view(cands[t["id"]]) if t["id"] in cands else None}
        for t in tasks
    ]


def _load_confirmed_task(ctx: OrgContext, task_id: str) -> dict:
    task = ctx.repo.get_task(task_id)
    if not task:
        raise NotFound("業務が見つかりません。")
    if task.get("status", "confirmed") != "confirmed":
        raise BadRequest("担当者が確定していない業務は評価できません。")
    return task


def assess_candidate(ctx: OrgContext, task_id: str, body: dict) -> dict:
    """減らせる時間・難しさ・改善案・導入費用を、コンサルタントが確定する。"""
    ctx.require("consultant")
    task = _load_confirmed_task(ctx, task_id)
    monthly_hours = v.monthly_minutes(task) / 60
    reduce = v.number(body, "reduceHours", lo=0, hi=10000)
    if reduce > monthly_hours + 1e-9:
        raise BadRequest(f"減らせる時間は、今の手間(月{monthly_hours:g}時間)以下にしてください。")
    cand = ctx.repo.get_candidate(task_id) or {"task_id": task_id}
    cand.update(
        {
            "reduce_hours": reduce,
            "difficulty": v.number(body, "difficulty", lo=1, hi=5, integer=True),
            "proposal": v.text(body, "proposal", required=False, max_len=500) or "",
            "cost": v.number(body, "cost", lo=0, hi=MAX_COST, integer=True, required=False),
            "source": "ai" if body.get("fromAi") is True else "manual",
            "assessed_by": ctx.user.user_id,
            "assessed_at": _now(),
        }
    )
    ctx.repo.put_candidate(cand)
    return _candidate_view(cand)


def decide_candidate(ctx: OrgContext, task_id: str, body: dict) -> dict:
    """お客様の判断(やりたい/保留/対象外)。選んだ人と日時を残す。null で未回答に戻す。"""
    ctx.require(*MANAGERS)
    _load_confirmed_task(ctx, task_id)
    cand = ctx.repo.get_candidate(task_id)
    if not cand:
        raise BadRequest("先に、コンサルタントが減らせる時間と難しさを評価してください。")
    decision = v.choice(body, "decision", v.DECISIONS, required=False)
    if decision is None:
        for k in ("decision", "decided_by", "decided_by_name", "decided_by_role", "decided_at"):
            cand.pop(k, None)
    else:
        cand.update(
            {
                "decision": decision,
                "decided_by": ctx.user.user_id,
                "decided_by_name": ctx.member.get("name") or ctx.user.email,
                "decided_by_role": ctx.role,
                "decided_at": _now(),
            }
        )
    ctx.repo.put_candidate(cand)
    return _candidate_view(cand)


def suggest_assessments(settings: Settings, ctx: OrgContext, body: dict) -> dict:
    """AI に評価の初期値を提案させる。保存はせず、コンサルタントが確かめてから assess_candidate で確定する。"""
    ctx.require("consultant")
    ids = body.get("taskIds")
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
        raise BadRequest("評価する業務を選んでください。")
    if len(set(ids)) > ai.MAX_ASSESS:
        raise BadRequest(f"一度にAIへ送れるのは{ai.MAX_ASSESS}件までです。")
    tasks = [_load_confirmed_task(ctx, i) for i in dict.fromkeys(ids)]
    ex = ai.extractor(settings)
    if ex is None:
        raise ServiceUnavailable()

    dept_names = {d["id"]: d["name"] for d in ctx.repo.list_departments()}
    payload = ai.assess_payload(tasks, dept_names)
    log = {
        "id": _new_id(),
        "sent_at": _now(),
        "provider": ex.provider,
        "model": ex.model,
        "chars": len(ai.assess_message(payload)),
        "sent_by": ctx.user.user_id,
        "kind": "assess",
    }
    try:
        raw = ex.assess(payload)
    except Exception:
        logger.exception("AI assessment failed")
        ctx.repo.put_ai_log({**log, "status": "failed", "items": 0})
        raise BadGateway()
    items = ai.sanitize_assessments(raw, tasks)
    ctx.repo.put_ai_log({**log, "status": "ok", "items": len(items)})
    return {"provider": ex.provider, "model": ex.model, "items": items}


# 提案書(第4段階) ------------------------------------------------------------
# 「やりたい」の業務をもとに画面で下書きを作り、コンサルタントが文面を直して版として保存する。
# 保存した版は、その時点の対象業務と数値を持つので、あとで評価を直しても過去の版は変わらない。
# PDF は、画面の印刷用レイアウトからブラウザの「PDFに保存」で作る(設計書「提案書出力」)。
MAX_PROPOSAL_ITEMS = 50
TEXT_FIELDS = {"intro": 3000, "current": 3000, "plan": 3000, "closing": 2000}
ZONES = ["now", "plan", "side", "skip"]


def _proposal_item(raw) -> dict:
    if not isinstance(raw, dict):
        raise BadRequest("items の形が正しくありません。")
    return {
        "task_id": v.text(raw, "taskId", max_len=64),
        "name": v.text(raw, "name", max_len=100),
        "department": v.text(raw, "department", required=False, max_len=50) or "",
        "monthly_hours": v.number(raw, "monthlyHours", lo=0, hi=10000),
        "reduce_hours": v.number(raw, "reduceHours", lo=0, hi=10000),
        "difficulty": v.number(raw, "difficulty", lo=1, hi=5, integer=True),
        "zone": v.choice(raw, "zone", ZONES),
        "proposal": v.text(raw, "proposal", required=False, max_len=500) or "",
        "cost": v.number(raw, "cost", lo=0, hi=MAX_COST, integer=True, required=False),
    }


def _proposal_view(p: dict, full: bool = True) -> dict:
    view = {
        "version": p["version"],
        "title": p.get("title", ""),
        "createdAt": p.get("created_at"),
        "createdByName": p.get("created_by_name"),
    }
    if full:
        view.update(
            {
                "recipient": p.get("recipient", ""),
                "author": p.get("author", ""),
                "issuedOn": p.get("issued_on"),
                "hourlyRate": p.get("hourly_rate"),
                **{k: p.get(k, "") for k in TEXT_FIELDS},
                "items": [
                    {
                        "taskId": it["task_id"],
                        "name": it["name"],
                        "department": it.get("department", ""),
                        "monthlyHours": it["monthly_hours"],
                        "reduceHours": it["reduce_hours"],
                        "difficulty": it["difficulty"],
                        "zone": it["zone"],
                        "proposal": it.get("proposal", ""),
                        "cost": it.get("cost"),
                    }
                    for it in p.get("items", [])
                ],
            }
        )
    return view


def list_proposals(ctx: OrgContext) -> list[dict]:
    ctx.require(*MANAGERS)
    return [_proposal_view(p, full=False) for p in ctx.repo.list_proposals()]


def get_proposal(ctx: OrgContext, version: str) -> dict:
    ctx.require(*MANAGERS)
    p = ctx.repo.get_proposal(int(version))
    if not p:
        raise NotFound("提案書が見つかりません。")
    return _proposal_view(p)


def save_proposal(ctx: OrgContext, body: dict) -> dict:
    """コンサルタントが、直した提案書を新しい版として保存する。"""
    ctx.require("consultant")
    items = body.get("items")
    if not isinstance(items, list) or not items:
        raise BadRequest("提案書に載せる業務がありません。")
    if len(items) > MAX_PROPOSAL_ITEMS:
        raise BadRequest(f"提案書に載せられる業務は{MAX_PROPOSAL_ITEMS}件までです。")
    issued_on = v.text(body, "issuedOn", max_len=10)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", issued_on):
        raise BadRequest("issuedOn は YYYY-MM-DD で指定してください。")
    proposal = {
        "title": v.text(body, "title", max_len=100),
        "recipient": v.text(body, "recipient", max_len=100),
        "author": v.text(body, "author", required=False, max_len=100) or "",
        "issued_on": issued_on,
        "hourly_rate": v.number(body, "hourlyRate", lo=1, hi=100000, integer=True),
        **{k: v.text(body, k, required=False, max_len=n) or "" for k, n in TEXT_FIELDS.items()},
        "items": [_proposal_item(it) for it in items],
        "created_at": _now(),
        "created_by": ctx.user.user_id,
        "created_by_name": ctx.member.get("name") or ctx.user.email,
    }
    for _ in range(3):
        latest = ctx.repo.list_proposals()
        proposal["version"] = (latest[0]["version"] if latest else 0) + 1
        if ctx.repo.add_proposal(proposal):
            return _proposal_view(proposal)
    raise Conflict("ほかの人が同時に保存しました。もう一度保存してください。")
