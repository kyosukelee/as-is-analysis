import os
import sys

import boto3
import pytest
from moto import mock_aws

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


@pytest.fixture()
def aws():
    os.environ.update(
        AWS_DEFAULT_REGION="ap-northeast-1",
        AWS_REGION="ap-northeast-1",
        AWS_ACCESS_KEY_ID="testing",
        AWS_SECRET_ACCESS_KEY="testing",
        TABLE_NAME="gyomu-tanaoroshi-test",
        TABLE_ARN="",
        TENANT_ROLE_ARN="",
        APP_URL="https://example.cloudfront.net",
        AI_PROVIDER="",
        AI_MODEL_ID="",
    )
    with mock_aws():
        ddb = boto3.client("dynamodb", region_name="ap-northeast-1")
        ddb.create_table(
            TableName="gyomu-tanaoroshi-test",
            AttributeDefinitions=[
                {"AttributeName": n, "AttributeType": "S"} for n in ("PK", "SK", "GSI1PK", "GSI1SK")
            ],
            KeySchema=[{"AttributeName": "PK", "KeyType": "HASH"}, {"AttributeName": "SK", "KeyType": "RANGE"}],
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "GSI1",
                    "KeySchema": [
                        {"AttributeName": "GSI1PK", "KeyType": "HASH"},
                        {"AttributeName": "GSI1SK", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                    "ProvisionedThroughput": {"ReadCapacityUnits": 10, "WriteCapacityUnits": 10},
                }
            ],
            ProvisionedThroughput={"ReadCapacityUnits": 15, "WriteCapacityUnits": 15},
        )
        idp = boto3.client("cognito-idp", region_name="ap-northeast-1")
        pool = idp.create_user_pool(PoolName="test", UsernameAttributes=["email"])
        os.environ["USER_POOL_ID"] = pool["UserPool"]["Id"]
        yield
