#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { GyomuStack } from '../lib/gyomu-stack';

const app = new App();

const senderEmail = app.node.tryGetContext('senderEmail');
if (!senderEmail) {
  throw new Error('senderEmail を指定してください(例: npx cdk deploy -c senderEmail=you@example.com)');
}

// リージョンは -c region=... で変えられる(既定は東京)
const region = app.node.tryGetContext('region') ?? 'ap-northeast-1';

new GyomuStack(app, 'GyomuTanaoroshi', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region },
  senderEmail,
  budgetEmail: app.node.tryGetContext('budgetEmail') ?? senderEmail,
  budgetUsd: Number(app.node.tryGetContext('budgetUsd') ?? 7),
  aiModelId: app.node.tryGetContext('aiModelId') || undefined,
  description: '業務棚卸し',
});
