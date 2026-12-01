# 業務棚卸し

顧客と一緒に業務を棚卸しし、自動化の候補を選ぶためのツールです。現在、次の機能が動きます。

- メールに届くコードでのログイン(パスワードなし・招待制)
- 会社ごとのデータ分離(Lambda の処理と IAM の権限の両方で守る)
- 担当者のスマホ画面:わたしの業務、業務の追加・編集(タップ中心の入力)
- コンサル・責任者の画面:業務一覧(全部門)、メンバーの招待、部門、設定(時給・区分のしきい値)
- 面談メモからのAI抽出(第2段階):コンサルが面談メモを貼ると、生成AI(Amazon Bedrock)が業務一覧の下書きを作る。コンサルが直して登録すると、担当者の画面に「AI下書き」として届き、担当者が確定する。送信のたびに「AI送信記録」に残る
- 自動化の優先順位(第3段階):コンサルが業務ごとに「減らせる時間・導入の難しさ(1〜5点)・改善案・導入費用」を評価する(AIに初期値を出させて直すこともできる)。業務は「すぐやる・計画して取り組む・ついでにやる・見送り候補」の4つの区分でマトリクスとおすすめ順の一覧に並び、責任者が候補ごとに「やりたい・保留・対象外」を選ぶ(選んだ人と日時が残る)
- 効果試算(第3段階):「やりたい」の業務の減らせる時間、年間の効果(減らせる時間 × 12 × 時給)、導入費用、回収期間を出す
- 提案書(第4段階):「やりたい」の業務から提案書の下書き(はじめに・現状・取り組む業務と改善案・効果のまとめ・進め方・おわりに)を作り、コンサルが文面を直して版として保存する。保存した版はその時点の業務と数値を持つ。責任者も版を開ける。A4 の印刷用レイアウトから、ブラウザの「PDFに保存」で PDF にする

設計書で第2段階以降に回した機能(事前診断、業務フローの図、導入後の効果測定など)は、この土台の上に足していきます。

## 構成

| 役割 | サービス | フォルダ |
| --- | --- | --- |
| 画面 | React(Vite)→ S3 + CloudFront | `frontend/` |
| API | API Gateway(HTTP API)+ Lambda(Python 3.12) | `backend/` |
| データベース | DynamoDB(プロビジョンド方式、テーブル15 + GSI1 10) | `backend/app/repository.py` |
| ログイン | Cognito(Essentials、メールのコード)+ SES | `frontend/src/lib/auth.ts` |
| AI | Amazon Bedrock(Converse API。モデルはデプロイ時に指定) | `backend/app/ai.py` |
| 構築 | CDK(TypeScript) | `infra/` |

画面と API は同じ URL で配信します(CloudFront の `/api/*` を API Gateway に転送)。リージョンは東京(ap-northeast-1)が既定です。AWSの新しい登録方式(プロジェクト型)で作ったアカウントは、割り当てられたリージョン(日本からの登録ならシドニー ap-southeast-2)でしか使えないため、下の `$region` をそのリージョンにしてください。

## 必要なもの

- Node.js 22(LTS)
- AWS CLI v2(`aws configure` などで、管理者権限のある認証情報を設定済みであること)
- (テストを動かす場合のみ)Python 3.12 以降

以下のコマンドはすべて PowerShell で実行します。PowerShell で `npm` や `npx` が「スクリプトの実行が無効」などのエラーで止まる場合は、`npm.cmd` / `npx.cmd` と書き換えて実行してください。`you@example.com` は、ご自身のメールアドレスに置き換えてください。

最初に、使うリージョンを決めておきます(PowerShell を開き直したら、もう一度実行してください)。

```powershell
$region = "ap-northeast-1"   # プロジェクト型のアカウントなら "ap-southeast-2" など
```

## はじめてのデプロイ

### 1. Zip を展開する

```powershell
Expand-Archive .\gyomu-tanaoroshi.zip -DestinationPath C:\dev
cd C:\dev\gyomu-tanaoroshi
```

### 2. 送信元のメールアドレスを SES で確認する

ログイン用のコードは、このアドレスから送られます。実行すると確認メールが届くので、本文のリンクを押してください。

```powershell
aws sesv2 create-email-identity --email-identity you@example.com --region $region
```

SES は最初「サンドボックス」状態で、**確認済みのアドレスにしかメールを送れません**。テストで招待する人のアドレスも、同じコマンドで確認しておいてください。実際の顧客に使ってもらう前に、AWS コンソールの SES →「アカウントダッシュボード」から本番アクセスを申請します。

### 3. 画面をビルドする

```powershell
cd frontend
npm ci
npm run build
cd ..
```

### 4. AWS に構築する

```powershell
cd infra
npm ci
$acct = aws sts get-caller-identity --query Account --output text
npx cdk bootstrap "aws://$acct/$region" -c region=$region -c senderEmail=you@example.com
npx cdk deploy -c region=$region -c senderEmail=you@example.com -c budgetEmail=you@example.com -c budgetUsd=7
cd ..
```

- `cdk bootstrap` は、このアカウントとリージョンで初めて CDK を使うときだけ必要です。アプリの設定を読み込むため、`senderEmail` の指定も必要です。
- `budgetUsd` は月の予算(米ドル)です。7ドルで約1,000円です。実績が80%、予測が100%を超えると `budgetEmail` にメールが届きます。
- 終わると `AppUrl`(画面の URL)と `UserPoolId` が表示されます。

### 5. 自分をコンサルタントとして登録する

```powershell
$pool = aws cloudformation describe-stacks --stack-name GyomuTanaoroshi --region $region --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text
aws cognito-idp admin-create-user --user-pool-id $pool --username you@example.com --user-attributes Name=email,Value=you@example.com Name=email_verified,Value=true --message-action SUPPRESS --region $region
aws cognito-idp admin-set-user-password --user-pool-id $pool --username you@example.com --password ("Gt-" + [guid]::NewGuid().ToString() + "-Aa1!") --permanent --region $region
aws cognito-idp admin-add-user-to-group --user-pool-id $pool --username you@example.com --group-name consultants --region $region
```

パスワードはランダムな値を設定するだけで、使いません(ログインはメールのコードで行います)。

### 6. ログインする

`AppUrl` をブラウザで開き、メールアドレスを入力してください。届いたコードを入れるとログインできます。

1. 「顧客企業を追加」で会社を作る(部門は自動で作られます)
2. 「メンバー」で責任者・担当者を招待する(表示された URL を本人に伝える)
3. 担当者はスマホでログインし、「業務を追加」から自分の業務を入力する

## AI(面談メモからの抽出・優先順位の評価)を使う

AI は、面談メモからの業務の抜き出し(第2段階)と、優先順位の評価の初期値(第3段階)に使います。優先順位の評価で送るのは業務の名前・部門・頻度・時間・道具・困っていることだけで、担当者の名前とメモは送りません。

AI を使うには、デプロイのときに Bedrock のモデル(推論プロファイル)ID を `aiModelId` で指定します。指定しなければ、AI の画面は「設定されていません」と表示され、ほかの機能はそのまま使えます。

### 1. そのリージョンで使えるモデルを確かめる

```powershell
'[{"role":"user","content":[{"text":"hello"}]}]' | Set-Content -Encoding ascii msg.json
aws bedrock-runtime converse --region $region --model-id <モデルID> --messages file://msg.json --query "output.message.content[0].text"
```

返事が返ってくれば、そのモデルを使えます。候補は次で一覧にできます。

```powershell
aws bedrock list-inference-profiles --region $region --query "inferenceProfileSummaries[].inferenceProfileId" --output text
```

- Anthropic(Claude)のモデルは、初回だけ利用目的の登録が必要です。「use case details have not been submitted」と出たら、AWS コンソールの Amazon Bedrock →「モデルカタログ」から登録してください。
- AWS の新しい登録方式(プロジェクト型)のアカウントは、リージョンをまたぐ推論プロファイル(`au.` などで始まるもの)が使えない場合があります。そのときは、そのリージョンだけで動くモデルを選びます。

### 2. モデルを指定してデプロイする

```powershell
cd infra
npx cdk deploy -c region=$region -c senderEmail=you@example.com -c budgetEmail=you@example.com -c budgetUsd=7 -c aiModelId=<モデルID>
cd ..
```

Lambda には、指定したモデルを呼ぶ権限だけが付きます。費用は使った分だけ(入力と出力の文字量に応じた課金)で、面談メモ1件あたりはごくわずかです。

## 更新するとき

```powershell
cd frontend; npm run build; cd ..
cd infra; npx cdk deploy -c region=$region -c senderEmail=you@example.com -c budgetEmail=you@example.com -c budgetUsd=7 -c aiModelId=<モデルID>; cd ..
```

## テスト(任意)

```powershell
cd backend
pip install -r requirements-dev.txt
python -m pytest
```

AWS は moto でモックするので、実際の AWS には接続しません。

## デモ版(ブラウザだけで動く)

ポートフォリオなどで試してもらうための版です。同じ画面を、ブラウザの中の模擬 API と架空の見本データで動かします(`frontend/src/lib/demoApi.ts`)。AWS は使わず、入力した内容はそのブラウザの中だけに残り、再読み込みすると元に戻ります。ログインは、メールのコードの代わりに立場(担当者・責任者・コンサルタント)を選ぶだけです。

```powershell
cd frontend
npm run build:demo
```

`frontend/dist-demo` に出力されたファイルを、GitHub Pages などの静的ホスティングにそのまま置けば公開できます(どのフォルダに置いても動きます)。

## 費用について

- Lambda・DynamoDB(合計25以内)・Cognito(月1万人まで)・CloudFront は、常時無料の範囲で使う設計です。
- 課金されるのは主に SES のメール送信、S3、API Gateway で、どれも使った分だけです。
- DynamoDB の容量を増やすときは、テーブルと GSI1 の合計を読み書きとも25以内に保ってください。25を超えた分から課金されます。

## 削除するとき

`npx cdk destroy` を実行しても、データを守るため DynamoDB のテーブルと Cognito のユーザープールは残ります(削除保護あり)。完全に消す場合は、AWS コンソールで削除保護を外してから削除してください。

## 主なファイル

```
backend/app/handler.py      API の入口(ルーティング)
backend/app/services.py     処理本体と役割ごとの権限
backend/app/repository.py   データの読み書き(リポジトリ層)
backend/app/tenancy.py      会社ごとに絞った DynamoDB 接続(STS + LeadingKeys)
backend/app/ai.py           生成AIの呼び出し(面談メモの抽出・優先順位の評価。Bedrock / 確認用の fake)と出力の整形
infra/lib/gyomu-stack.ts    AWS の構成一式
frontend/src/screens/       画面(面談メモの AI 抽出は Interview.tsx、優先順位は Priority.tsx、効果試算は Effect.tsx、提案書は Proposal.tsx)
frontend/src/lib/proposal.ts 提案書の下書きづくりと集計
frontend/src/lib/priority.ts 区分・年間効果・回収期間・おすすめ順の計算(保存せず、画面で毎回計算する)
```
