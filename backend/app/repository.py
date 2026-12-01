"""データの読み書きをまとめた層(リポジトリ層)。

API の処理からは DynamoDB を直接呼ばず、必ずここを通す。データベースを変えるときは、
この層を差し替えればよい(設計書「変更に備えた作り」)。

キーの設計(シングルテーブル):
  顧客企業   PK=ORG#{org}  SK=META
  所属       PK=ORG#{org}  SK=MEMBER#{user}   GSI1PK=USER#{user}            GSI1SK=ORG#{org}
  部門       PK=ORG#{org}  SK=DEPT#{dept}
  業務       PK=ORG#{org}  SK=TASK#{task}     GSI1PK=ORG#{org}#USER#{担当者} GSI1SK=TASK#{task}
  面談メモ   PK=ORG#{org}  SK=INTERVIEW#{日付}#{id}
  AI送信記録 PK=ORG#{org}  SK=AILOG#{日時}#{id}
  自動化候補 PK=ORG#{org}  SK=CAND#{task}      (業務ごとの評価と、お客様の判断)
  提案書     PK=ORG#{org}  SK=PROPOSAL#{版:4桁}  (保存した版ごとの本文)
"""
from decimal import Decimal

from boto3.dynamodb.conditions import Key

from .errors import NotFound

GSI1 = "GSI1"


def _plain(value):
    """DynamoDB の Decimal を JSON にできる値へ戻す。"""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, list):
        return [_plain(v) for v in value]
    if isinstance(value, set):
        return sorted(_plain(v) for v in value)
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return value


def _strip_keys(item: dict) -> dict:
    return {k: v for k, v in _plain(item).items() if k not in ("PK", "SK", "GSI1PK", "GSI1SK", "type")}


def _query_all(table, **kwargs) -> list[dict]:
    items, start = [], None
    while True:
        if start:
            kwargs["ExclusiveStartKey"] = start
        res = table.query(**kwargs)
        items.extend(res.get("Items", []))
        start = res.get("LastEvaluatedKey")
        if not start:
            return items


def _to_dynamo(value):
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    if isinstance(value, dict):
        return {k: _to_dynamo(v) for k, v in value.items()}
    return value


class MembershipLookup:
    """利用者がどの顧客企業に所属しているかを引く(GSI1 の USER#)。"""

    def __init__(self, table):
        self.table = table

    def list_for_user(self, user_id: str) -> list[dict]:
        items = _query_all(
            self.table,
            IndexName=GSI1,
            KeyConditionExpression=Key("GSI1PK").eq(f"USER#{user_id}"),
        )
        return [
            {"orgId": it["org_id"], "orgName": it.get("org_name", ""), "role": it["role"]}
            for it in items
        ]


class OrgRepository:
    """1つの顧客企業の中のデータを扱う。table はその企業に権限を絞った接続。"""

    def __init__(self, table, org_id: str):
        self.table = table
        self.org_id = org_id
        self.pk = f"ORG#{org_id}"

    # 顧客企業 ------------------------------------------------------------
    def get_org(self) -> dict | None:
        it = self.table.get_item(Key={"PK": self.pk, "SK": "META"}).get("Item")
        return _strip_keys(it) if it else None

    def put_org(self, org: dict) -> None:
        self.table.put_item(Item=_to_dynamo({"PK": self.pk, "SK": "META", "type": "org", **org}))

    def update_org(self, changes: dict) -> dict:
        if not changes:
            return self.get_org()
        names = {f"#{k}": k for k in changes}
        values = {f":{k}": _to_dynamo(v) for k, v in changes.items()}
        expr = "SET " + ", ".join(f"#{k} = :{k}" for k in changes)
        try:
            res = self.table.update_item(
                Key={"PK": self.pk, "SK": "META"},
                UpdateExpression=expr,
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                ConditionExpression="attribute_exists(PK)",
                ReturnValues="ALL_NEW",
            )
        except self.table.meta.client.exceptions.ConditionalCheckFailedException:
            raise NotFound("顧客企業が見つかりません。")
        return _strip_keys(res["Attributes"])

    # 所属 ----------------------------------------------------------------
    def get_member(self, user_id: str) -> dict | None:
        it = self.table.get_item(Key={"PK": self.pk, "SK": f"MEMBER#{user_id}"}).get("Item")
        return _strip_keys(it) if it else None

    def list_members(self) -> list[dict]:
        items = _query_all(
            self.table,
            KeyConditionExpression=Key("PK").eq(self.pk) & Key("SK").begins_with("MEMBER#"),
        )
        return [_strip_keys(it) for it in items]

    def put_member(self, member: dict, org_name: str) -> None:
        user_id = member["user_id"]
        self.table.put_item(
            Item=_to_dynamo(
                {
                    "PK": self.pk,
                    "SK": f"MEMBER#{user_id}",
                    "GSI1PK": f"USER#{user_id}",
                    "GSI1SK": self.pk,
                    "type": "member",
                    "org_id": self.org_id,
                    "org_name": org_name,
                    **member,
                }
            )
        )

    # 部門 ----------------------------------------------------------------
    def list_departments(self) -> list[dict]:
        items = _query_all(
            self.table,
            KeyConditionExpression=Key("PK").eq(self.pk) & Key("SK").begins_with("DEPT#"),
        )
        depts = [_strip_keys(it) for it in items]
        return sorted(depts, key=lambda d: (d.get("sort_order", 0), d.get("name", "")))

    def put_department(self, dept: dict) -> None:
        self.table.put_item(
            Item=_to_dynamo({"PK": self.pk, "SK": f"DEPT#{dept['id']}", "type": "dept", **dept})
        )

    # 業務 ----------------------------------------------------------------
    def list_tasks(self) -> list[dict]:
        items = _query_all(
            self.table,
            KeyConditionExpression=Key("PK").eq(self.pk) & Key("SK").begins_with("TASK#"),
        )
        return [_strip_keys(it) for it in items]

    def list_tasks_for(self, user_id: str) -> list[dict]:
        items = _query_all(
            self.table,
            IndexName=GSI1,
            KeyConditionExpression=Key("GSI1PK").eq(f"{self.pk}#USER#{user_id}"),
        )
        return [_strip_keys(it) for it in items]

    def get_task(self, task_id: str) -> dict | None:
        it = self.table.get_item(Key={"PK": self.pk, "SK": f"TASK#{task_id}"}).get("Item")
        return _strip_keys(it) if it else None

    def put_task(self, task: dict) -> None:
        item = {"PK": self.pk, "SK": f"TASK#{task['id']}", "type": "task", **task}
        if task.get("assignee_id"):
            item["GSI1PK"] = f"{self.pk}#USER#{task['assignee_id']}"
            item["GSI1SK"] = f"TASK#{task['id']}"
        self.table.put_item(Item=_to_dynamo(item))

    def delete_task(self, task_id: str) -> None:
        self.table.delete_item(Key={"PK": self.pk, "SK": f"TASK#{task_id}"})
        self.delete_candidate(task_id)

    # 提案書 --------------------------------------------------------------
    def list_proposals(self) -> list[dict]:
        """版の一覧(本文は読まない)。新しい版が先。"""
        items = _query_all(
            self.table,
            KeyConditionExpression=Key("PK").eq(self.pk) & Key("SK").begins_with("PROPOSAL#"),
            ProjectionExpression="version, title, created_at, created_by_name",
            ScanIndexForward=False,
        )
        return [_plain(it) for it in items]

    def get_proposal(self, version: int) -> dict | None:
        it = self.table.get_item(Key={"PK": self.pk, "SK": f"PROPOSAL#{version:04d}"}).get("Item")
        return _strip_keys(it) if it else None

    def add_proposal(self, proposal: dict) -> bool:
        """新しい版として書く。同じ版がすでにあれば False(同時に保存したとき)。"""
        try:
            self.table.put_item(
                Item=_to_dynamo({"PK": self.pk, "SK": f"PROPOSAL#{proposal['version']:04d}", "type": "proposal", **proposal}),
                ConditionExpression="attribute_not_exists(SK)",
            )
            return True
        except self.table.meta.client.exceptions.ConditionalCheckFailedException:
            return False

    # 自動化候補 ----------------------------------------------------------
    def list_candidates(self) -> list[dict]:
        items = _query_all(
            self.table,
            KeyConditionExpression=Key("PK").eq(self.pk) & Key("SK").begins_with("CAND#"),
        )
        return [_strip_keys(it) for it in items]

    def get_candidate(self, task_id: str) -> dict | None:
        it = self.table.get_item(Key={"PK": self.pk, "SK": f"CAND#{task_id}"}).get("Item")
        return _strip_keys(it) if it else None

    def put_candidate(self, cand: dict) -> None:
        self.table.put_item(
            Item=_to_dynamo({"PK": self.pk, "SK": f"CAND#{cand['task_id']}", "type": "candidate", **cand})
        )

    def delete_candidate(self, task_id: str) -> None:
        self.table.delete_item(Key={"PK": self.pk, "SK": f"CAND#{task_id}"})

    # 面談メモ ------------------------------------------------------------
    def put_interview(self, interview: dict) -> None:
        sk = f"INTERVIEW#{interview['held_on']}#{interview['id']}"
        self.table.put_item(Item=_to_dynamo({"PK": self.pk, "SK": sk, "type": "interview", **interview}))

    def get_interview(self, interview_id: str) -> dict | None:
        items = _query_all(
            self.table,
            KeyConditionExpression=Key("PK").eq(self.pk) & Key("SK").begins_with("INTERVIEW#"),
        )
        found = next((it for it in items if it.get("id") == interview_id), None)
        return _strip_keys(found) if found else None

    # AI送信記録 ----------------------------------------------------------
    def put_ai_log(self, log: dict) -> None:
        sk = f"AILOG#{log['sent_at']}#{log['id']}"
        self.table.put_item(Item=_to_dynamo({"PK": self.pk, "SK": sk, "type": "ailog", **log}))

    def list_ai_logs(self) -> list[dict]:
        items = _query_all(
            self.table,
            KeyConditionExpression=Key("PK").eq(self.pk) & Key("SK").begins_with("AILOG#"),
            ScanIndexForward=False,
        )
        return [_strip_keys(it) for it in items]
