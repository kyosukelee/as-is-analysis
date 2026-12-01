"""第3段階:自動化候補の評価(コンサル)、AIの提案、お客様の判断(責任者)。"""
import json

from botocore.stub import ANY, Stubber

from app import ai
from app.config import load
from tests.test_ai import fake_ai  # noqa: F401 (AI を fake にするフィクスチャ)
from tests.test_api import TASK, call, invite, setup_org, user_id_of


def setup_with_tasks():
    org_id = setup_org()
    invite(org_id, "c1", "boss@example.com", "owner", name="社長")
    invite(org_id, "c1", "yamada@example.com", "staff", name="山田 花子")
    owner = user_id_of(org_id, "c1", "boss@example.com")
    staff = user_id_of(org_id, "c1", "yamada@example.com")
    _, t1 = call("POST", f"/orgs/{org_id}/tasks", staff, TASK)  # 毎月180分 = 月3時間
    _, t2 = call("POST", f"/orgs/{org_id}/tasks", staff, {**TASK, "name": "入金の確認", "frequency": "w", "minutesPerTime": 60})
    _, draft = call("POST", f"/orgs/{org_id}/tasks", staff, {**TASK, "name": "下書き", "status": "draft"})
    return org_id, owner, staff, t1, t2, draft


def test_assess_and_decide(aws):
    org_id, owner, staff, t1, t2, draft = setup_with_tasks()

    status, rows = call("GET", f"/orgs/{org_id}/candidates", "c1")
    assert status == 200
    # 下書きの業務は候補に入らない。未評価の候補は candidate が null
    assert sorted(r["task"]["name"] for r in rows) == ["入金の確認", "請求書の発行"]
    assert all(r["candidate"] is None for r in rows)

    body = {"reduceHours": 2.5, "difficulty": 2, "proposal": "受注データから請求書を自動で作る", "cost": 120000}
    status, cand = call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}", "c1", body)
    assert status == 200, cand
    assert cand["reduceHours"] == 2.5 and cand["difficulty"] == 2 and cand["cost"] == 120000 and cand["source"] == "manual"

    # 責任者が判断する。選んだ人と日時が残る
    status, cand = call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}/decision", owner, {"decision": "want"})
    assert status == 200
    assert cand["decision"] == "want" and cand["decidedByName"] == "社長" and cand["decidedByRole"] == "owner"
    assert cand["decidedAt"]

    # 評価し直しても判断は残る
    _, cand = call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}", "c1", {**body, "reduceHours": 3, "fromAi": True})
    assert cand["decision"] == "want" and cand["reduceHours"] == 3 and cand["source"] == "ai"

    # 未回答に戻す
    _, cand = call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}/decision", owner, {"decision": None})
    assert cand["decision"] is None and cand["decidedByName"] is None

    _, rows = call("GET", f"/orgs/{org_id}/candidates", owner)
    by_name = {r["task"]["name"]: r["candidate"] for r in rows}
    assert by_name["請求書の発行"]["reduceHours"] == 3 and by_name["入金の確認"] is None

    # 業務を消すと、評価も消える
    assert call("DELETE", f"/orgs/{org_id}/tasks/{t1['id']}", "c1")[0] == 204
    _, rows = call("GET", f"/orgs/{org_id}/candidates", "c1")
    assert [r["task"]["name"] for r in rows] == ["入金の確認"]


def test_permissions_and_validation(aws):
    org_id, owner, staff, t1, t2, draft = setup_with_tasks()
    ok = {"reduceHours": 1, "difficulty": 3}
    # 担当者は候補を見られない。責任者は評価できない
    assert call("GET", f"/orgs/{org_id}/candidates", staff)[0] == 403
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}", owner, ok)[0] == 403
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}/decision", staff, {"decision": "want"})[0] == 403
    # 評価の前に判断はできない
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}/decision", owner, {"decision": "want"})[0] == 400
    # 値の範囲(今の手間は月3時間)
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}", "c1", {**ok, "reduceHours": 3.5})[0] == 400
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}", "c1", {**ok, "difficulty": 6})[0] == 400
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}", "c1", {**ok, "difficulty": 2.5})[0] == 400
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}", "c1", {**ok, "cost": -1})[0] == 400
    # 確定していない業務は評価できない。ない業務は 404
    assert call("PUT", f"/orgs/{org_id}/candidates/{draft['id']}", "c1", ok)[0] == 400
    assert call("PUT", f"/orgs/{org_id}/candidates/000000000000", "c1", ok)[0] == 404
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}", "c1", ok)[0] == 200
    assert call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}/decision", owner, {"decision": "maybe"})[0] == 400
    # コンサルも判断を記録できる(打ち合わせの場で代わりに入力する場合)
    _, cand = call("PUT", f"/orgs/{org_id}/candidates/{t1['id']}/decision", "c1", {"decision": "hold"})
    assert cand["decidedByRole"] == "consultant"


def test_other_org_cannot_touch_candidates(aws):
    org_id, owner, staff, t1, t2, draft = setup_with_tasks()
    other = setup_org("c2")
    assert call("GET", f"/orgs/{org_id}/candidates", "c2")[0] == 404
    assert call("PUT", f"/orgs/{other}/candidates/{t1['id']}", "c2", {"reduceHours": 1, "difficulty": 1})[0] == 404


def test_ai_suggestions(fake_ai):
    org_id, owner, staff, t1, t2, draft = setup_with_tasks()
    status, res = call("POST", f"/orgs/{org_id}/candidates/ai-suggestions", "c1", {"taskIds": [t1["id"], t2["id"]]})
    assert status == 201, res
    by_id = {i["taskId"]: i for i in res["items"]}
    # 転記がある → 6割。紙を使う → 難しさ3。今の手間を超えない
    assert by_id[t1["id"]] == {"taskId": t1["id"], "reduceHours": 2.0, "difficulty": 3, "proposal": "(確認用の仮の改善案)"}
    assert by_id[t2["id"]]["reduceHours"] <= 4

    # 保存はされない(コンサルが確かめてから確定する)
    _, rows = call("GET", f"/orgs/{org_id}/candidates", "c1")
    assert all(r["candidate"] is None for r in rows)

    _, logs = call("GET", f"/orgs/{org_id}/ai-logs", "c1")
    assert logs[0]["kind"] == "assess" and logs[0]["items"] == 2 and logs[0]["status"] == "ok"

    # 権限と入力
    assert call("POST", f"/orgs/{org_id}/candidates/ai-suggestions", owner, {"taskIds": [t1["id"]]})[0] == 403
    assert call("POST", f"/orgs/{org_id}/candidates/ai-suggestions", "c1", {"taskIds": []})[0] == 400
    assert call("POST", f"/orgs/{org_id}/candidates/ai-suggestions", "c1", {"taskIds": [draft["id"]]})[0] == 400


def test_ai_suggestions_without_ai(aws):
    org_id, owner, staff, t1, t2, draft = setup_with_tasks()
    status, body = call("POST", f"/orgs/{org_id}/candidates/ai-suggestions", "c1", {"taskIds": [t1["id"]]})
    assert status == 503


def test_assess_payload_has_no_names_or_memo():
    task = {**{"id": "t1", "name": "請求書の発行", "frequency": "m", "minutes_per_time": 180},
            "tools": ["paper"], "pain_tags": ["copy"], "memo": "山田さんの携帯 090-xxxx", "assignee_id": "u1",
            "department_id": "d1"}
    payload = ai.assess_payload([task], {"d1": "経理"})
    assert payload == [{"id": "t1", "name": "請求書の発行", "department": "経理", "frequency": "毎月",
                        "minutes_per_time": 180, "monthly_hours": 3.0, "tools": ["紙"], "pain_tags": ["転記・二重入力"]}]
    assert "山田" not in ai.assess_message(payload)


def test_sanitize_assessments():
    tasks = [{"id": "a", "frequency": "m", "minutes_per_time": 120}, {"id": "b", "frequency": "d", "minutes_per_time": 30}]
    raw = [
        {"task_id": "a", "reduce_hours": 9, "difficulty": 9, "proposal": "x" * 300},  # 上限で切る
        {"task_id": "a", "reduce_hours": 1, "difficulty": 1, "proposal": "重複"},  # 2回目は捨てる
        {"task_id": "zzz", "reduce_hours": 1, "difficulty": 1},  # 送っていない業務
        {"task_id": "b", "reduce_hours": "abc", "difficulty": "2.4", "proposal": None},
        "壊れた値",
    ]
    out = ai.sanitize_assessments(raw, tasks)
    assert out[0] == {"taskId": "a", "reduceHours": 2.0, "difficulty": 5, "proposal": "x" * 200}
    assert out[1] == {"taskId": "b", "reduceHours": 0.0, "difficulty": 2, "proposal": ""}
    assert len(out) == 2


def test_bedrock_assess_request(aws):
    import os

    os.environ.update(AI_PROVIDER="bedrock", AI_MODEL_ID="au.anthropic.claude-haiku-4-5-20251001-v1:0")
    try:
        ex = ai.extractor(load())
        stub = Stubber(ex.client)
        tool_input = {"assessments": [{"task_id": "t1", "reduce_hours": 1.5, "difficulty": 2, "proposal": "案"}]}
        response = {
            "output": {"message": {"role": "assistant", "content": [{"toolUse": {"toolUseId": "1", "name": "record_assessments", "input": tool_input}}]}},
            "stopReason": "tool_use",
            "usage": {"inputTokens": 1, "outputTokens": 1, "totalTokens": 2},
            "metrics": {"latencyMs": 1},
        }
        stub.add_response("converse", response, {"modelId": "au.anthropic.claude-haiku-4-5-20251001-v1:0", "system": ANY, "messages": ANY, "toolConfig": ANY, "inferenceConfig": ANY})
        payload = [{"id": "t1", "name": "請求書の発行"}]
        with stub:
            assert ex.assess(payload) == tool_input["assessments"]
        msg = ai.assess_message(payload)
        assert msg.startswith("<tasks>") and json.loads(msg[len("<tasks>\n"):-len("\n</tasks>")]) == payload
    finally:
        os.environ.update(AI_PROVIDER="", AI_MODEL_ID="")
