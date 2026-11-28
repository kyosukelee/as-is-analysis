"""ログイン中の利用者の情報。

API Gateway(HTTP API)の JWT オーソライザーがトークンを検証済みなので、
ここでは検証済みのクレームを読むだけにする。ログイン方式を変えるときは、
この関数だけを差し替えればよい(設計書「変更に備えた作り」)。
"""
from dataclasses import dataclass

from .errors import Unauthorized


@dataclass(frozen=True)
class CurrentUser:
    user_id: str
    email: str
    is_consultant: bool


def current_user(event: dict, consultant_group: str) -> CurrentUser:
    claims = (
        event.get("requestContext", {})
        .get("authorizer", {})
        .get("jwt", {})
        .get("claims", {})
    )
    sub = claims.get("sub")
    if not sub:
        raise Unauthorized()
    groups = _parse_groups(claims.get("cognito:groups"))
    return CurrentUser(
        user_id=sub,
        email=claims.get("email", "") or claims.get("username", ""),
        is_consultant=consultant_group in groups,
    )


def _parse_groups(raw) -> list[str]:
    """HTTP API はグループを "[a b]" のような文字列で渡すことがあるため両方に対応する。"""
    if not raw:
        return []
    if isinstance(raw, list):
        return [str(g) for g in raw]
    text = str(raw).strip().strip("[]")
    return [g for g in text.replace(",", " ").split() if g]
