"""環境変数から設定を読む。Lambda では CDK が値を入れる。"""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    table_name: str
    table_arn: str
    tenant_role_arn: str  # 空ならテナント用ロールを使わない(ローカルテスト用)
    user_pool_id: str
    app_url: str
    consultant_group: str
    region: str
    ai_provider: str  # bedrock / fake / 空(AIなし)
    ai_model_id: str


def load() -> Settings:
    return Settings(
        table_name=os.environ.get("TABLE_NAME", "gyomu-tanaoroshi"),
        table_arn=os.environ.get("TABLE_ARN", ""),
        tenant_role_arn=os.environ.get("TENANT_ROLE_ARN", ""),
        user_pool_id=os.environ.get("USER_POOL_ID", ""),
        app_url=os.environ.get("APP_URL", ""),
        consultant_group=os.environ.get("CONSULTANT_GROUP", "consultants"),
        region=os.environ.get("AWS_REGION", "ap-northeast-1"),
        ai_provider=os.environ.get("AI_PROVIDER", ""),
        ai_model_id=os.environ.get("AI_MODEL_ID", ""),
    )
