"""第4段階:提案書の版の保存(コンサル)と閲覧(責任者)。"""
from tests.test_api import call, invite, setup_org, user_id_of

ITEM = {
    "taskId": "abcdef123456",
    "name": "月次の売上集計",
    "department": "経理",
    "monthlyHours": 6,
    "reduceHours": 5,
    "difficulty": 2,
    "zone": "now",
    "proposal": "会計ソフトのデータを自動で集計し、月報にする。",
    "cost": 50000,
}
DOC = {
    "title": "業務改善のご提案",
    "recipient": "サンプル商事株式会社 御中",
    "author": "李 匡祐",
    "issuedOn": "2026-12-02",
    "hourlyRate": 2000,
    "intro": "本書は、業務の棚卸しの結果をもとに…",
    "current": "棚卸しした業務は月40時間でした。",
    "plan": "第1期:月次の売上集計",
    "closing": "ご検討をお願いいたします。",
    "items": [ITEM, {**ITEM, "taskId": "abcdef654321", "name": "受注の入力", "zone": "plan", "cost": None, "proposal": ""}],
}


def setup():
    org_id = setup_org()
    invite(org_id, "c1", "boss@example.com", "owner", name="社長")
    invite(org_id, "c1", "yamada@example.com", "staff", name="山田 花子")
    return org_id, user_id_of(org_id, "c1", "boss@example.com"), user_id_of(org_id, "c1", "yamada@example.com")


def test_save_versions_and_read(aws):
    org_id, owner, staff = setup()
    assert call("GET", f"/orgs/{org_id}/proposals", "c1") == (200, [])

    status, v1 = call("POST", f"/orgs/{org_id}/proposals", "c1", DOC)
    assert status == 201, v1
    assert v1["version"] == 1 and v1["items"][1]["cost"] is None and v1["hourlyRate"] == 2000

    status, v2 = call("POST", f"/orgs/{org_id}/proposals", "c1", {**DOC, "title": "業務改善のご提案(改訂)", "items": [ITEM]})
    assert status == 201 and v2["version"] == 2

    # 一覧は新しい版が先で、本文は含めない
    status, versions = call("GET", f"/orgs/{org_id}/proposals", owner)
    assert status == 200
    assert [p["version"] for p in versions] == [2, 1]
    assert versions[0]["title"] == "業務改善のご提案(改訂)" and "items" not in versions[0]

    # 責任者も版を開ける。保存した時点の業務と数値がそのまま返る
    status, got = call("GET", f"/orgs/{org_id}/proposals/1", owner)
    assert status == 200
    assert got["items"][0] == ITEM and len(got["items"]) == 2
    assert got["intro"] == DOC["intro"] and got["issuedOn"] == "2026-12-02"
    assert got["createdByName"]

    assert call("GET", f"/orgs/{org_id}/proposals/9", "c1")[0] == 404


def test_permissions_and_validation(aws):
    org_id, owner, staff = setup()
    # 保存できるのはコンサルだけ。担当者は見られない
    assert call("POST", f"/orgs/{org_id}/proposals", owner, DOC)[0] == 403
    assert call("GET", f"/orgs/{org_id}/proposals", staff)[0] == 403
    # 他社のコンサルは触れない
    setup_org("c2")
    assert call("GET", f"/orgs/{org_id}/proposals", "c2")[0] == 404

    bad = [
        {**DOC, "items": []},
        {**DOC, "items": [ITEM] * 51},
        {**DOC, "issuedOn": "2026/12/02"},
        {**DOC, "title": ""},
        {**DOC, "intro": "あ" * 3001},
        {**DOC, "items": [{**ITEM, "zone": "later"}]},
        {**DOC, "items": [{**ITEM, "difficulty": 6}]},
        {**DOC, "items": [{**ITEM, "cost": -1}]},
        {**DOC, "items": ["壊れた値"]},
    ]
    for body in bad:
        assert call("POST", f"/orgs/{org_id}/proposals", "c1", body)[0] == 400, body
