import os

import boto3
import pytest
from botocore.stub import ANY, Stubber

from app import ai
from app.config import load
from tests.test_api import call, invite, setup_org, user_id_of

NOTE = """経理の山田さんの話
・請求書の発行(毎月、半日くらい。受注一覧から手で写している)
・入金の確認
"""
DEPTS = [{"id": "d1", "name": "経理"}, {"id": "d2", "name": "在庫・物流"}]
MEMBERS = [{"userId": "u1", "name": "山田 花子", "role": "staff"}]


# ---- AI の出力の整え方 -------------------------------------------------------
def test_sanitize_keeps_only_allowed_values():
    raw = [
        {
            "name": " 請求書の発行 ",
            "department": "経理",
            "assignee": "山田　花子",  # 全角スペースでも一致させる
            "frequency": "m",
            "minutes_per_time": 180,
            "tools": ["excel", "fax", "paper"],
            "pain_tags": ["copy", "angry"],
            "estimated": ["minutes_per_time", "name"],
            "evidence": "受注一覧から手で写している",
        },
        {"name": "出荷", "department": "存在しない部門", "assignee": "知らない人", "frequency": "x", "minutes_per_time": "abc"},
        {"name": ""},
        "not a dict",
    ]
    items = ai.sanitize_items(raw, DEPTS, MEMBERS)
    assert len(items) == 2
    first, second = items
    assert first["name"] == "請求書の発行"
    assert first["departmentId"] == "d1" and first["assigneeId"] == "u1"
    assert first["tools"] == ["excel", "paper"] and first["painTags"] == ["copy"]
    assert first["estimatedFields"] == ["minutes_per_time"]
    assert second["departmentId"] is None and second["assigneeId"] is None
    assert second["frequency"] == "m" and second["minutesPerTime"] == 60
    assert second["estimatedFields"] == ["frequency", "minutes_per_time"]


def test_sanitize_clamps_and_limits():
    raw = [{"name": f"業務{i}", "frequency": "d", "minutes_per_time": 99999} for i in range(40)]
    items = ai.sanitize_items(raw, DEPTS, MEMBERS)
    assert len(items) == ai.MAX_ITEMS
    assert items[0]["minutesPerTime"] == 2400
    assert ai.sanitize_items({"tasks": []}, DEPTS, MEMBERS) == []


def test_parse_tool_use_and_text_fallback():
    tool = {"output": {"message": {"content": [{"toolUse": {"name": "record_tasks", "input": {"tasks": [{"name": "A"}]}}}]}}}
    assert ai.parse_converse_output(tool) == [{"name": "A"}]
    text = {"output": {"message": {"content": [{"text": '結果です {"tasks": [{"name": "B"}]} 以上'}]}}}
    assert ai.parse_converse_output(text) == [{"name": "B"}]
    assert ai.parse_converse_output({"output": {"message": {"content": [{"text": "なし"}]}}}) == []


def test_bedrock_extractor_sends_note_as_data(aws):
    os.environ.update(AI_PROVIDER="bedrock", AI_MODEL_ID="au.anthropic.claude-haiku-4-5-20251001-v1:0")
    ex = ai.extractor(load())
    stub = Stubber(ex.client)
    response = {
        "output": {"message": {"role": "assistant", "content": [{"toolUse": {"toolUseId": "t1", "name": "record_tasks", "input": {"tasks": [{"name": "請求書の発行", "frequency": "m", "minutes_per_time": 180}]}}}]}},
        "stopReason": "tool_use",
        "usage": {"inputTokens": 10, "outputTokens": 10, "totalTokens": 20},
        "metrics": {"latencyMs": 100},
    }
    stub.add_response("converse", response, {"modelId": "au.anthropic.claude-haiku-4-5-20251001-v1:0", "system": ANY, "messages": ANY, "toolConfig": ANY, "inferenceConfig": ANY})
    with stub:
        raw = ex.extract(NOTE, DEPTS, MEMBERS)
    assert raw[0]["name"] == "請求書の発行"
    os.environ.update(AI_PROVIDER="", AI_MODEL_ID="")


def test_user_message_wraps_note():
    msg = ai._user_message(NOTE, DEPTS, MEMBERS)
    assert "<note>" in msg and "</note>" in msg and "経理、在庫・物流" in msg and "山田 花子" in msg


# ---- API --------------------------------------------------------------------
@pytest.fixture()
def fake_ai(aws):
    os.environ["AI_PROVIDER"] = "fake"
    yield
    os.environ["AI_PROVIDER"] = ""


def test_ai_status(aws):
    status, body = call("GET", "/ai/status", "c1", consultant=True)
    assert status == 200 and body["enabled"] is False
    os.environ["AI_PROVIDER"] = "fake"
    _, body = call("GET", "/ai/status", "c1", consultant=True)
    assert body["enabled"] is True and body["provider"] == "fake"
    os.environ["AI_PROVIDER"] = ""


def test_extract_and_register_drafts(fake_ai):
    org_id = setup_org()
    invite(org_id, "c1", "yamada@example.com", "staff", name="山田 花子")
    staff = user_id_of(org_id, "c1", "yamada@example.com")

    status, result = call("POST", f"/orgs/{org_id}/interviews/extract", "c1", {"note": NOTE, "heldOn": "2026-12-01"})
    assert status == 201, result
    assert [i["name"] for i in result["items"]] == ["請求書の発行(毎月、半日くらい。受注一覧から手で写している)", "入金の確認"]
    assert result["items"][0]["assigneeId"] == staff

    items = [{**result["items"][0], "name": "請求書の発行", "minutesPerTime": 180, "estimatedFields": ["frequency"]}]
    status, created = call("POST", f"/orgs/{org_id}/tasks/ai-drafts", "c1", {"interviewId": result["interviewId"], "items": items})
    assert status == 201, created
    assert created[0]["source"] == "ai" and created[0]["status"] == "draft"
    assert created[0]["estimatedFields"] == ["frequency"]

    # 担当者の「わたしの業務」に AI 下書きとして出る
    _, mine = call("GET", f"/orgs/{org_id}/tasks", staff, query={"scope": "mine"})
    assert [(t["name"], t["source"], t["status"]) for t in mine] == [("請求書の発行", "ai", "draft")]
    # 担当者が「このままでOK」を押すと確定する
    _, confirmed = call("PUT", f"/orgs/{org_id}/tasks/{mine[0]['id']}", staff, {"status": "confirmed"})
    assert confirmed["status"] == "confirmed"

    _, logs = call("GET", f"/orgs/{org_id}/ai-logs", "c1")
    assert logs[0]["status"] == "ok" and logs[0]["items"] == 2 and logs[0]["chars"] == len(NOTE.strip())


def test_extract_permissions_and_validation(fake_ai):
    org_id = setup_org()
    invite(org_id, "c1", "boss@example.com", "owner")
    owner = user_id_of(org_id, "c1", "boss@example.com")
    assert call("POST", f"/orgs/{org_id}/interviews/extract", owner, {"note": NOTE})[0] == 403
    assert call("POST", f"/orgs/{org_id}/interviews/extract", "c1", {"note": "短い"})[0] == 400
    assert call("POST", f"/orgs/{org_id}/interviews/extract", "c1", {"note": NOTE, "heldOn": "12/01"})[0] == 400
    assert call("POST", f"/orgs/{org_id}/tasks/ai-drafts", "c1", {"interviewId": "nothing", "items": [{}]})[0] == 400
    _, result = call("POST", f"/orgs/{org_id}/interviews/extract", "c1", {"note": NOTE})
    bad = [{**result["items"][0], "departmentId": "nope"}]
    assert call("POST", f"/orgs/{org_id}/tasks/ai-drafts", "c1", {"interviewId": result["interviewId"], "items": bad})[0] == 400
    assert call("GET", f"/orgs/{org_id}/ai-logs", owner)[0] == 200


def test_extract_without_ai_returns_503(aws):
    org_id = setup_org()
    status, body = call("POST", f"/orgs/{org_id}/interviews/extract", "c1", {"note": NOTE})
    assert status == 503 and body["error"] == "ai_unavailable"


def test_extract_failure_is_logged(fake_ai, monkeypatch):
    org_id = setup_org()

    def boom(*_args, **_kwargs):
        raise RuntimeError("model down")

    monkeypatch.setattr(ai.FakeExtractor, "extract", boom)
    status, body = call("POST", f"/orgs/{org_id}/interviews/extract", "c1", {"note": NOTE})
    assert status == 502 and body["error"] == "ai_failed"
    _, logs = call("GET", f"/orgs/{org_id}/ai-logs", "c1")
    assert logs[0]["status"] == "failed"
