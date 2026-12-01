import * as path from 'path';
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';

export interface GyomuStackProps extends StackProps {
  /** ログイン用のコードを送るメールアドレス(SES で確認済みのもの) */
  readonly senderEmail: string;
  /** 予算アラートの通知先 */
  readonly budgetEmail: string;
  /** 月の予算(米ドル)。約1,000円を想定 */
  readonly budgetUsd: number;
  /** 面談メモの AI 抽出に使う Bedrock のモデル(推論プロファイル)ID。空なら AI を使わない */
  readonly aiModelId?: string;
}

/**
 * 業務棚卸し(第1段階)
 * 画面: S3 + CloudFront / API: API Gateway(HTTP API)+ Lambda / DB: DynamoDB / ログイン: Cognito
 */
export class GyomuStack extends Stack {
  constructor(scope: Construct, id: string, props: GyomuStackProps) {
    super(scope, id, props);

    // ---- データベース(プロビジョンド方式。テーブル15 + GSI1 10 = 合計25で常時無料の範囲) ----
    const table = new dynamodb.Table(this, 'Table', {
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PROVISIONED,
      readCapacity: 15,
      writeCapacity: 15,
      tableClass: dynamodb.TableClass.STANDARD,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    table.addGlobalSecondaryIndex({
      indexName: 'GSI1',
      partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
      readCapacity: 10,
      writeCapacity: 10,
    });

    // ---- ログイン(メールに届くコード。Essentials プラン + SES) ----
    const userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: 'gyomu-tanaoroshi',
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: false, // 招待制
      signInAliases: { email: true },
      signInPolicy: { allowedFirstAuthFactors: { password: true, emailOtp: true } },
      standardAttributes: { email: { required: true, mutable: true } },
      passwordPolicy: { minLength: 12, requireLowercase: true, requireUppercase: true, requireDigits: true, requireSymbols: true },
      accountRecovery: cognito.AccountRecovery.NONE,
      email: cognito.UserPoolEmail.withSES({
        fromEmail: props.senderEmail,
        fromName: '業務棚卸し',
        sesRegion: this.region,
      }),
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const consultantGroup = new cognito.CfnUserPoolGroup(this, 'ConsultantGroup', {
      userPoolId: userPool.userPoolId,
      groupName: 'consultants',
      description: 'コンサルタント(顧客企業を作成できる)',
    });
    const client = userPool.addClient('WebClient', {
      authFlows: { user: true },
      generateSecret: false,
      preventUserExistenceErrors: true,
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
    });

    // ---- 画面の置き場(非公開の S3。CloudFront からだけ読む) ----
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ---- API(Lambda) ----
    const apiFn = new lambda.Function(this, 'ApiFunction', {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.ARM_64,
      handler: 'app.handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend'), {
        exclude: ['tests', '**/__pycache__', '.pytest_cache', '*.pyc'],
      }),
      memorySize: 256,
      timeout: Duration.seconds(29), // AI の応答を待つため(API Gateway の上限30秒に合わせる)
      logGroup: new logs.LogGroup(this, 'ApiLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
      environment: {
        TABLE_NAME: table.tableName,
        TABLE_ARN: table.tableArn,
        USER_POOL_ID: userPool.userPoolId,
        CONSULTANT_GROUP: 'consultants',
        AI_PROVIDER: props.aiModelId ? 'bedrock' : '',
        AI_MODEL_ID: props.aiModelId ?? '',
      },
    });

    // Lambda 自身の権限: 所属一覧(GSI1)の Query だけ。業務データはテナント用ロール経由で扱う
    apiFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: [`${table.tableArn}/index/GSI1`],
      }),
    );
    apiFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword'],
        resources: [userPool.userPoolArn],
      }),
    );

    // 面談メモの AI 抽出: 指定したモデル(推論プロファイルとその元のモデル)だけを呼べる
    if (props.aiModelId) {
      apiFn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['bedrock:InvokeModel'],
          resources: [
            `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${props.aiModelId}`,
            `arn:aws:bedrock:*::foundation-model/${props.aiModelId.replace(/^(au|jp|apac|us|eu|global)\./, '')}`,
          ],
        }),
      );
    }

    // テナント用ロール: 引き受けるときに顧客企業ごとのセッションポリシー(LeadingKeys)で絞る
    const tenantRole = new iam.Role(this, 'TenantDataRole', {
      assumedBy: new iam.ArnPrincipal(apiFn.role!.roleArn),
      description: 'Per-tenant scoped access to the gyomu-tanaoroshi table (narrowed by session policy)',
      maxSessionDuration: Duration.hours(1),
    });
    tenantRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:DeleteItem',
          'dynamodb:Query',
          'dynamodb:BatchGetItem',
          'dynamodb:BatchWriteItem',
          'dynamodb:ConditionCheckItem',
        ],
        resources: [table.tableArn, `${table.tableArn}/index/*`],
      }),
    );
    apiFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['sts:AssumeRole'], resources: [tenantRole.roleArn] }),
    );
    apiFn.addEnvironment('TENANT_ROLE_ARN', tenantRole.roleArn);

    // ---- API Gateway(HTTP API)。ID トークンを検証し、リクエスト数に上限をかける ----
    const httpApi = new apigw.HttpApi(this, 'HttpApi', {
      apiName: 'gyomu-tanaoroshi',
      createDefaultStage: false,
    });
    new apigw.HttpStage(this, 'DefaultStage', {
      httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 10, burstLimit: 20 },
    });
    const authorizer = new HttpJwtAuthorizer(
      'CognitoAuthorizer',
      `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
      { jwtAudience: [client.userPoolClientId] },
    );
    httpApi.addRoutes({
      path: '/api/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration: new HttpLambdaIntegration('ApiIntegration', apiFn),
      authorizer,
    });

    // ---- CloudFront(画面と API を同じドメインで配信) ----
    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(
        // 拡張子のないパス(画面の URL)は index.html を返す
        "function handler(event){var r=event.request;if(!r.uri.includes('.')){r.uri='/index.html';}return r;}",
      ),
    });
    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        functionAssociations: [{ function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(`${httpApi.apiId}.execute-api.${this.region}.amazonaws.com`),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          // キャッシュしないので、ログインのトークン(Authorization)をそのまま API に渡せる
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
      },
    });
    const appUrl = `https://${distribution.distributionDomainName}`;
    apiFn.addEnvironment('APP_URL', appUrl);

    // 画面のファイルと、画面が読む設定ファイル(config.json)を置く
    new s3deploy.BucketDeployment(this, 'DeploySite', {
      destinationBucket: siteBucket,
      sources: [
        s3deploy.Source.asset(path.join(__dirname, '../../frontend/dist')),
        s3deploy.Source.jsonData('config.json', {
          region: this.region,
          userPoolId: userPool.userPoolId,
          clientId: client.userPoolClientId,
        }),
      ],
      distribution,
      distributionPaths: ['/*'],
    });

    // ---- 予算アラート(実績が80%、予測が100%を超えたらメール) ----
    new budgets.CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: 'gyomu-tanaoroshi-monthly',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: props.budgetUsd, unit: 'USD' },
      },
      notificationsWithSubscribers: [
        {
          notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 80, thresholdType: 'PERCENTAGE' },
          subscribers: [{ subscriptionType: 'EMAIL', address: props.budgetEmail }],
        },
        {
          notification: { notificationType: 'FORECASTED', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' },
          subscribers: [{ subscriptionType: 'EMAIL', address: props.budgetEmail }],
        },
      ],
    });

    new CfnOutput(this, 'AppUrl', { value: appUrl });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: client.userPoolClientId });
    new CfnOutput(this, 'TableName', { value: table.tableName });
    new CfnOutput(this, 'ConsultantGroupName', { value: consultantGroup.groupName! });
  }
}
