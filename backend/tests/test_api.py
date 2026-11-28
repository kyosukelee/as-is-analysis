import json

from app.handler import lambda_handler
from app.tenancy import session_policy


def call(method, path, user, body=None, query=None, consultant=False):
    claims = {"sub": user, "email": f"{user}@example.com"}
    if consultant:
        claims["cognito:groups"] = "[consultants]"
    event = {
        "rawPath": f"/api{path}",
        "requestContext": {"http": {"method": method}, "authorizer": {"jwt": {"claims": claims}}},
        "queryStringParameters": query,
        "body": json.dumps(body) if body is not None else None,
    }
    res = lambda_handler(event, None)
    payload = json.loads(res["body"]) if res["body"] else None
    return res["statusCode"], payload


def setup_org(consultant="c1"):
    status, org = call("POST", "/orgs", consultant, {"name": "サンプル商事"}, consultant=True)
    assert status == 201
    return org["id"]


def invite(org_id, by, email, role, name="テスト"):
    return call("POST", f"/orgs/{org_id}/members", by, {"email": email, "name": name, "role": role})


def user_id_of(org_id, consultant, email):
    _, members = call("GET", f"/orgs/{org_id}/members", consultant)
    return next(m["userId"] for m in members if m["email"] == email)


TASK = {
    "name": "請求書の発行",
    "frequency": "m",
    "minutesPerTime": 180,
    "tools": ["paper", "excel"],
    "painTags": ["wait", "copy"],
    "memo": "社長の確認待ち",
}


def test_consultant_creates_org_with_template(aws):
    org_id = setup_org()
    status, me = call("GET", "/me", "c1", consultant=True)
    assert status == 200
    assert me["user"]["isConsultant"] is True
    assert me["memberships"] == [{"orgId": org_id, "orgName": "サンプル商事", "role": "consultant"}]
    _, depts = call("GET", f"/orgs/{org_id}/departments", "c1")
    assert [d["name"] for d in depts][:2] == ["経理", "総務"]
    _, org = call("GET", f"/orgs/{org_id}", "c1")
    assert org["thresholdHours"] == 4 and org["thresholdDifficulty"] == 2.5 and org["hourlyRate"] == 2000


def test_non_consultant_cannot_create_org(aws):
    status, _ = call("POST", "/orgs", "x", {"name": "A"})
    assert status == 403


def test_staff_sees_only_own_tasks(aws):
    org_id = setup_org()
    assert invite(org_id, "c1", "a@example.com", "staff")[0] == 201
    assert invite(org_id, "c1", "b@example.com", "staff")[0] == 201
    a = user_id_of(org_id, "c1", "a@example.com")
    b = user_id_of(org_id, "c1", "b@example.com")

    status, task = call("POST", f"/orgs/{org_id}/tasks", a, TASK)
    assert status == 201
    assert task["monthlyMinutes"] == 180
    assert task["tools"] == ["excel", "paper"]  # 定義順に並ぶ
    assert task["assigneeId"] == a

    _, b_tasks = call("GET", f"/orgs/{org_id}/tasks", b, query={"scope": "all"})
    assert b_tasks == []  # scope=all を指定しても他人の業務は見えない
    assert call("GET", f"/orgs/{org_id}/tasks/{task['id']}", b)[0] == 404
    assert call("PUT", f"/orgs/{org_id}/tasks/{task['id']}", b, {"name": "x"})[0] == 404

    _, a_tasks = call("GET", f"/orgs/{org_id}/tasks", a)
    assert [t["id"] for t in a_tasks] == [task["id"]]
    _, all_tasks = call("GET", f"/orgs/{org_id}/tasks", "c1")
    assert len(all_tasks) == 1


def test_staff_cannot_reassign_or_invite(aws):
    org_id = setup_org()
    invite(org_id, "c1", "a@example.com", "staff")
    a = user_id_of(org_id, "c1", "a@example.com")
    _, task = call("POST", f"/orgs/{org_id}/tasks", a, {**TASK, "assigneeId": "c1"})
    assert task["assigneeId"] == a  # 担当者は自分になる
    assert call("PUT", f"/orgs/{org_id}/tasks/{task['id']}", a, {"assigneeId": "c1"})[0] == 403
    assert invite(org_id, a, "z@example.com", "staff")[0] == 403
    assert call("GET", f"/orgs/{org_id}/members", a)[0] == 403


def test_owner_can_invite_staff_only(aws):
    org_id = setup_org()
    invite(org_id, "c1", "boss@example.com", "owner")
    owner = user_id_of(org_id, "c1", "boss@example.com")
    assert invite(org_id, owner, "s@example.com", "staff")[0] == 201
    assert invite(org_id, owner, "o2@example.com", "owner")[0] == 400
    assert call("PATCH", f"/orgs/{org_id}", owner, {"thresholdHours": 2})[0] == 403


def test_duplicate_invite_conflicts(aws):
    org_id = setup_org()
    assert invite(org_id, "c1", "a@example.com", "staff")[0] == 201
    status, payload = invite(org_id, "c1", "A@example.com", "staff")
    assert status == 409, payload


def test_other_org_is_hidden(aws):
    org1 = setup_org("c1")
    setup_org("c2")
    assert call("GET", f"/orgs/{org1}", "c2", consultant=True)[0] == 404
    assert call("GET", f"/orgs/{org1}/tasks", "c2", consultant=True)[0] == 404


def test_consultant_updates_thresholds(aws):
    org_id = setup_org()
    status, org = call("PATCH", f"/orgs/{org_id}", "c1", {"thresholdHours": 2, "hourlyRate": 2500})
    assert status == 200
    assert org["thresholdHours"] == 2 and org["hourlyRate"] == 2500
    assert call("PATCH", f"/orgs/{org_id}", "c1", {"thresholdDifficulty": 9})[0] == 400


def test_validation_errors(aws):
    org_id = setup_org()
    assert call("POST", f"/orgs/{org_id}/tasks", "c1", {**TASK, "frequency": "x"})[0] == 400
    assert call("POST", f"/orgs/{org_id}/tasks", "c1", {**TASK, "minutesPerTime": 1})[0] == 400
    assert call("POST", f"/orgs/{org_id}/tasks", "c1", {**TASK, "tools": ["fax"]})[0] == 400
    assert call("POST", f"/orgs/{org_id}/tasks", "c1", {**TASK, "name": ""})[0] == 400


def test_edit_clears_estimated_flag_and_delete(aws):
    org_id = setup_org()
    _, task = call("POST", f"/orgs/{org_id}/tasks", "c1", TASK)
    # AI の下書きを模して「推定」の印を付ける
    from app.config import load
    from app.repository import OrgRepository
    from app.tenancy import tenant_table

    repo = OrgRepository(tenant_table(load(), org_id), org_id)
    stored = repo.get_task(task["id"])
    stored["estimated_fields"] = ["frequency", "minutes_per_time"]
    repo.put_task(stored)

    _, updated = call("PUT", f"/orgs/{org_id}/tasks/{task['id']}", "c1", {"minutesPerTime": 120})
    assert updated["estimatedFields"] == ["frequency"]
    assert updated["monthlyMinutes"] == 120
    assert call("DELETE", f"/orgs/{org_id}/tasks/{task['id']}", "c1")[0] == 204
    assert call("GET", f"/orgs/{org_id}/tasks/{task['id']}", "c1")[0] == 404


def test_unknown_route_and_missing_auth(aws):
    assert call("GET", "/nothing", "c1")[0] == 404
    res = lambda_handler({"rawPath": "/api/me", "requestContext": {"http": {"method": "GET"}}}, None)
    assert res["statusCode"] == 401


def test_session_policy_limits_to_org():
    policy = session_policy("arn:aws:dynamodb:ap-northeast-1:123:table/t", "abc123abc123")
    cond = policy["Statement"][0]["Condition"]["ForAllValues:StringLike"]["dynamodb:LeadingKeys"]
    assert cond == ["ORG#abc123abc123", "ORG#abc123abc123#*"]
    assert "arn:aws:dynamodb:ap-northeast-1:123:table/t/index/*" in policy["Statement"][0]["Resource"]
