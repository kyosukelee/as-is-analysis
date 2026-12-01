"""入力のチェックと、選択肢(汎用テンプレート)の定義。"""
import re

from .errors import BadRequest

# 頻度 → 月あたりの回数(設計書「汎用テンプレート」)
FREQUENCIES = {"d": 20, "w": 4, "m": 1, "y": 0.25}
TOOLS = ["excel", "paper", "phone", "mail", "soft", "other"]
PAIN_TAGS = ["copy", "stamp", "solo", "wait", "search", "sum"]
ROLES = ["consultant", "owner", "staff"]
STATUSES = ["draft", "confirmed"]
DECISIONS = ["want", "hold", "out"]  # やりたい / 保留 / 対象外
DEFAULT_DEPARTMENTS = ["経理", "総務", "人事", "営業", "購買", "在庫・物流", "現場業務"]

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def text(body: dict, key: str, *, required: bool = True, max_len: int = 100) -> str | None:
    value = body.get(key)
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            raise BadRequest(f"{key} を入力してください。")
        return None
    if not isinstance(value, str):
        raise BadRequest(f"{key} は文字列で指定してください。")
    value = value.strip()
    if len(value) > max_len:
        raise BadRequest(f"{key} は{max_len}文字以内で入力してください。")
    return value


def number(body: dict, key: str, *, lo: float, hi: float, required: bool = True, integer: bool = False):
    value = body.get(key)
    if value is None:
        if required:
            raise BadRequest(f"{key} を入力してください。")
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise BadRequest(f"{key} は数値で指定してください。")
    if integer and int(value) != value:
        raise BadRequest(f"{key} は整数で指定してください。")
    if not lo <= value <= hi:
        raise BadRequest(f"{key} は{lo}〜{hi}の範囲で指定してください。")
    return int(value) if integer else value


def choice(body: dict, key: str, options, *, required: bool = True, default=None):
    value = body.get(key, default)
    if value is None:
        if required:
            raise BadRequest(f"{key} を選んでください。")
        return None
    if value not in options:
        raise BadRequest(f"{key} の値が正しくありません。")
    return value


def choices(body: dict, key: str, options) -> list[str]:
    value = body.get(key, [])
    if not isinstance(value, list) or any(v not in options for v in value):
        raise BadRequest(f"{key} の値が正しくありません。")
    return sorted(set(value), key=options.index)


def email(body: dict, key: str = "email") -> str:
    value = text(body, key, max_len=254).lower()
    if not _EMAIL.match(value):
        raise BadRequest("メールアドレスの形式が正しくありません。")
    return value


def monthly_minutes(task: dict) -> float:
    return task.get("minutes_per_time", 0) * FREQUENCIES.get(task.get("frequency"), 0)
