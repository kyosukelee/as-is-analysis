"""利用者の招待(Cognito)。

招待した人は、メールに届くコードでログインする。Cognito はパスワードを必須とするため、
本人も知らない長いランダムなパスワードを設定しておき、パスワードでは使わない。
"""
import secrets
import string

import boto3

from .config import Settings


def _random_password() -> str:
    alphabet = string.ascii_letters + string.digits
    core = "".join(secrets.choice(alphabet) for _ in range(40))
    return core + "Aa1!"  # どのパスワード規則でも通るように各種類を1文字ずつ足す


def ensure_user(settings: Settings, email: str, name: str | None) -> str:
    """メールアドレスの利用者がいなければ作り、その利用者ID(sub)を返す。"""
    client = boto3.client("cognito-idp", region_name=settings.region)
    try:
        user = client.admin_get_user(UserPoolId=settings.user_pool_id, Username=email)
        attrs = {a["Name"]: a["Value"] for a in user["UserAttributes"]}
        return attrs["sub"]
    except client.exceptions.UserNotFoundException:
        pass

    attributes = [
        {"Name": "email", "Value": email},
        {"Name": "email_verified", "Value": "true"},
    ]
    if name:
        attributes.append({"Name": "name", "Value": name})
    created = client.admin_create_user(
        UserPoolId=settings.user_pool_id,
        Username=email,
        UserAttributes=attributes,
        MessageAction="SUPPRESS",  # 仮パスワードのメールは送らない
    )
    client.admin_set_user_password(
        UserPoolId=settings.user_pool_id,
        Username=email,
        Password=_random_password(),
        Permanent=True,
    )
    attrs = {a["Name"]: a["Value"] for a in created["User"]["Attributes"]}
    return attrs["sub"]
