"""API で使う例外。handler がHTTPレスポンスに変換する。"""


class ApiError(Exception):
    status = 400
    code = "bad_request"

    def __init__(self, message: str = "", *, code: str | None = None):
        super().__init__(message)
        self.message = message or self.__class__.__doc__ or ""
        if code:
            self.code = code


class BadRequest(ApiError):
    """入力内容に誤りがあります。"""
    status = 400
    code = "bad_request"


class Unauthorized(ApiError):
    """ログインが必要です。"""
    status = 401
    code = "unauthorized"


class Forbidden(ApiError):
    """この操作を行う権限がありません。"""
    status = 403
    code = "forbidden"


class NotFound(ApiError):
    """対象が見つかりません。"""
    status = 404
    code = "not_found"


class Conflict(ApiError):
    """すでに登録されています。"""
    status = 409
    code = "conflict"


class BadGateway(ApiError):
    """AI の呼び出しに失敗しました。時間をおいてもう一度お試しください。"""
    status = 502
    code = "ai_failed"


class ServiceUnavailable(ApiError):
    """この環境では AI が設定されていません。"""
    status = 503
    code = "ai_unavailable"
