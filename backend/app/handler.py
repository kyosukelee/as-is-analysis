"""Lambda の入口。API Gateway(HTTP API)からのリクエストを各処理に振り分ける。

画面と同じドメインの /api/* から CloudFront 経由で届くため、パスの先頭の /api は取り除く。
"""
import json
import logging
import re

from . import services
from .auth import current_user
from .config import load
from .errors import ApiError, BadRequest, NotFound

logger = logging.getLogger()
logger.setLevel(logging.INFO)

ORG = r"(?P<org_id>[0-9a-f]{12})"
TASK = r"(?P<task_id>[0-9a-f]{12})"

# (メソッド, パス, 処理, 顧客企業の中の処理か)
ROUTES = [
    ("GET", r"/me", lambda s, u, ctx, b, q, p: services.me(s, u), False),
    ("GET", r"/ai/status", lambda s, u, ctx, b, q, p: services.ai_status(s), False),
    ("POST", r"/orgs", lambda s, u, ctx, b, q, p: services.create_org(s, u, b), False),
    ("GET", rf"/orgs/{ORG}", lambda s, u, ctx, b, q, p: services.get_org(ctx), True),
    ("PATCH", rf"/orgs/{ORG}", lambda s, u, ctx, b, q, p: services.update_org(ctx, b), True),
    ("GET", rf"/orgs/{ORG}/departments", lambda s, u, ctx, b, q, p: services.list_departments(ctx), True),
    ("POST", rf"/orgs/{ORG}/departments", lambda s, u, ctx, b, q, p: services.create_department(ctx, b), True),
    ("GET", rf"/orgs/{ORG}/members", lambda s, u, ctx, b, q, p: services.list_members(ctx), True),
    ("POST", rf"/orgs/{ORG}/members", lambda s, u, ctx, b, q, p: services.invite_member(s, ctx, b), True),
    ("GET", rf"/orgs/{ORG}/tasks", lambda s, u, ctx, b, q, p: services.list_tasks(ctx, q.get("scope", "all")), True),
    ("POST", rf"/orgs/{ORG}/tasks", lambda s, u, ctx, b, q, p: services.create_task(ctx, b), True),
    ("POST", rf"/orgs/{ORG}/tasks/ai-drafts", lambda s, u, ctx, b, q, p: services.create_ai_drafts(ctx, b), True),
    ("POST", rf"/orgs/{ORG}/interviews/extract", lambda s, u, ctx, b, q, p: services.extract_from_interview(s, ctx, b), True),
    ("GET", rf"/orgs/{ORG}/ai-logs", lambda s, u, ctx, b, q, p: services.list_ai_logs(ctx), True),
    ("GET", rf"/orgs/{ORG}/proposals", lambda s, u, ctx, b, q, p: services.list_proposals(ctx), True),
    ("POST", rf"/orgs/{ORG}/proposals", lambda s, u, ctx, b, q, p: services.save_proposal(ctx, b), True),
    ("GET", rf"/orgs/{ORG}/proposals/(?P<version>[0-9]{{1,4}})", lambda s, u, ctx, b, q, p: services.get_proposal(ctx, p["version"]), True),
    ("GET", rf"/orgs/{ORG}/candidates", lambda s, u, ctx, b, q, p: services.list_candidates(ctx), True),
    ("POST", rf"/orgs/{ORG}/candidates/ai-suggestions", lambda s, u, ctx, b, q, p: services.suggest_assessments(s, ctx, b), True),
    ("PUT", rf"/orgs/{ORG}/candidates/{TASK}", lambda s, u, ctx, b, q, p: services.assess_candidate(ctx, p["task_id"], b), True),
    ("PUT", rf"/orgs/{ORG}/candidates/{TASK}/decision", lambda s, u, ctx, b, q, p: services.decide_candidate(ctx, p["task_id"], b), True),
    ("GET", rf"/orgs/{ORG}/tasks/{TASK}", lambda s, u, ctx, b, q, p: services.get_task(ctx, p["task_id"]), True),
    ("PUT", rf"/orgs/{ORG}/tasks/{TASK}", lambda s, u, ctx, b, q, p: services.update_task(ctx, p["task_id"], b), True),
    ("DELETE", rf"/orgs/{ORG}/tasks/{TASK}", lambda s, u, ctx, b, q, p: services.delete_task(ctx, p["task_id"]), True),
]
_COMPILED = [(m, re.compile(f"^{path}$"), fn, scoped) for m, path, fn, scoped in ROUTES]


def _response(status: int, payload) -> dict:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"},
        "body": json.dumps(payload, ensure_ascii=False) if payload is not None else "",
    }


def _parse_body(event: dict) -> dict:
    raw = event.get("body")
    if not raw:
        return {}
    if event.get("isBase64Encoded"):
        import base64

        raw = base64.b64decode(raw).decode("utf-8")
    try:
        body = json.loads(raw)
    except json.JSONDecodeError:
        raise BadRequest("リクエストの形式が正しくありません。")
    if not isinstance(body, dict):
        raise BadRequest("リクエストの形式が正しくありません。")
    return body


def _path(event: dict) -> str:
    path = event.get("rawPath") or "/"
    if path.startswith("/api/") or path == "/api":
        path = path[4:] or "/"
    return path.rstrip("/") or "/"


def lambda_handler(event, _context):
    settings = load()
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = _path(event)
    try:
        for m, pattern, fn, scoped in _COMPILED:
            match = pattern.match(path)
            if not match or m != method:
                continue
            user = current_user(event, settings.consultant_group)
            params = match.groupdict()
            ctx = services.org_context(settings, user, params["org_id"]) if scoped else None
            result = fn(settings, user, ctx, _parse_body(event), event.get("queryStringParameters") or {}, params)
            if result is None:
                return _response(204, None)
            status = 201 if method == "POST" else 200
            return _response(status, result)
        raise NotFound("APIが見つかりません。")
    except ApiError as err:
        return _response(err.status, {"error": err.code, "message": err.message})
    except Exception:  # 想定外のエラーは中身を返さず記録だけする
        logger.exception("unhandled error: %s %s", method, path)
        return _response(500, {"error": "internal", "message": "サーバーでエラーが発生しました。"})
