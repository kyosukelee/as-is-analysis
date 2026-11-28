"""顧客企業(テナント)ごとに権限を絞った DynamoDB への接続を作る。

Lambda 自身の権限では、業務データにほとんど触れない。顧客企業のデータを読み書きするときは、
STS でテナント用ロールを引き受け、そのとき「パーティションキーが ORG#{org_id} で始まる
データだけ」に絞ったセッションポリシー(dynamodb:LeadingKeys)を付ける。
アプリのコードに誤りがあっても、他社のデータには AWS 側の権限で届かない。
"""
import json
import time

import boto3

from .config import Settings

# 温まった Lambda で使い回す(顧客企業ごと、期限の少し前まで)
_cache: dict[str, tuple[float, object]] = {}
_SESSION_SECONDS = 900
_REUSE_SECONDS = 600

_DATA_ACTIONS = [
    "dynamodb:GetItem",
    "dynamodb:PutItem",
    "dynamodb:UpdateItem",
    "dynamodb:DeleteItem",
    "dynamodb:Query",
    "dynamodb:BatchGetItem",
    "dynamodb:BatchWriteItem",
    "dynamodb:ConditionCheckItem",
]


def org_pk(org_id: str) -> str:
    return f"ORG#{org_id}"


def session_policy(table_arn: str, org_id: str) -> dict:
    """テナント用ロールに重ねるセッションポリシー。実際の権限は両者の重なりだけになる。"""
    return {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Action": _DATA_ACTIONS,
                "Resource": [table_arn, f"{table_arn}/index/*"],
                "Condition": {
                    "ForAllValues:StringLike": {
                        "dynamodb:LeadingKeys": [org_pk(org_id), f"{org_pk(org_id)}#*"]
                    }
                },
            }
        ],
    }


def tenant_table(settings: Settings, org_id: str):
    """顧客企業 org_id のデータだけを扱える Table を返す。"""
    dynamodb = boto3.resource("dynamodb", region_name=settings.region)
    if not settings.tenant_role_arn:
        # ローカルテストではロールを引き受けない
        return dynamodb.Table(settings.table_name)

    now = time.time()
    hit = _cache.get(org_id)
    if hit and now - hit[0] < _REUSE_SECONDS:
        return hit[1]

    table_arn = settings.table_arn
    sts =boto3.client("sts", region_name=settings.region)
    creds = sts.assume_role(
        RoleArn=settings.tenant_role_arn,
        RoleSessionName=f"org-{org_id}"[:64],
        Policy=json.dumps(session_policy(table_arn, org_id)),
        DurationSeconds=_SESSION_SECONDS,
    )["Credentials"]
    scoped = boto3.resource(
        "dynamodb",
        region_name=settings.region,
        aws_access_key_id=creds["AccessKeyId"],
        aws_secret_access_key=creds["SecretAccessKey"],
        aws_session_token=creds["SessionToken"],
    ).Table(settings.table_name)
    _cache[org_id] = (now, scoped)
    return scoped


def lookup_table(settings: Settings):
    """所属一覧(GSI1 の USER#)を引くための接続。Lambda 自身のロールで、GSI1 の Query だけが許可されている。"""
    return boto3.resource("dynamodb", region_name=settings.region).Table(settings.table_name)
