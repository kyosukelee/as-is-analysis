// ログイン(Cognito のメールのコード)。SDK を使わず、Cognito の公開 API を直接呼ぶ。
// ログイン方式を変えるときは、このファイルだけを差し替える(設計書「変更に備えた作り」)。
import { storage } from './storage';

export interface AppConfig {
  region: string;
  userPoolId: string;
  clientId: string;
}

interface Tokens {
  idToken: string;
  refreshToken: string;
  expiresAt: number; // ミリ秒
}

const KEY = 'gyomu.tokens';
let config: AppConfig | null = null;
let tokens: Tokens | null = null;

export class AuthError extends Error {}

export function initAuth(cfg: AppConfig): void {
  config = cfg;
  const saved = storage.get(KEY);
  if (saved) {
    try {
      tokens = JSON.parse(saved) as Tokens;
    } catch {
      storage.remove(KEY);
    }
  }
}

async function cognito<T>(action: string, body: object): Promise<T> {
  if (!config) throw new AuthError('設定が読み込まれていません。');
  const res = await fetch(`https://cognito-idp.${config.region}.amazonaws.com/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': `AWSCognitoIdentityProviderService.${action}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const type = String(data.__type ?? '');
    if (type.includes('CodeMismatch') || type.includes('NotAuthorized')) {
      throw new AuthError('コードが正しくないか、期限が切れています。もう一度お試しください。');
    }
    if (type.includes('LimitExceeded') || type.includes('TooManyRequests')) {
      throw new AuthError('試行回数が多すぎます。しばらく待ってからお試しください。');
    }
    throw new AuthError('ログインできませんでした。メールアドレスをご確認ください。');
  }
  return data as T;
}

function save(result: { IdToken: string; RefreshToken?: string; ExpiresIn: number }): void {
  tokens = {
    idToken: result.IdToken,
    refreshToken: result.RefreshToken ?? tokens?.refreshToken ?? '',
    expiresAt: Date.now() + result.ExpiresIn * 1000,
  };
  storage.set(KEY, JSON.stringify(tokens));
}

/** メールアドレスにコードを送る。戻り値は次の手順で使うセッション */
export async function sendCode(email: string): Promise<string> {
  const res = await cognito<{ ChallengeName?: string; Session?: string }>('InitiateAuth', {
    AuthFlow: 'USER_AUTH',
    ClientId: config!.clientId,
    AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: 'EMAIL_OTP' },
  });
  if (res.ChallengeName !== 'EMAIL_OTP' || !res.Session) {
    throw new AuthError('このメールアドレスではログインできません。');
  }
  return res.Session;
}

export async function verifyCode(email: string, code: string, session: string): Promise<void> {
  const res = await cognito<{ AuthenticationResult?: { IdToken: string; RefreshToken: string; ExpiresIn: number } }>(
    'RespondToAuthChallenge',
    {
      ClientId: config!.clientId,
      ChallengeName: 'EMAIL_OTP',
      Session: session,
      ChallengeResponses: { USERNAME: email, EMAIL_OTP_CODE: code },
    },
  );
  if (!res.AuthenticationResult) throw new AuthError('コードが正しくありません。');
  save(res.AuthenticationResult);
}

async function refresh(): Promise<void> {
  if (!tokens?.refreshToken) throw new AuthError('ログインが必要です。');
  const res = await cognito<{ AuthenticationResult: { IdToken: string; ExpiresIn: number } }>('InitiateAuth', {
    AuthFlow: 'REFRESH_TOKEN_AUTH',
    ClientId: config!.clientId,
    AuthParameters: { REFRESH_TOKEN: tokens.refreshToken },
  });
  save(res.AuthenticationResult);
}

export function isSignedIn(): boolean {
  return Boolean(tokens?.refreshToken);
}

/** API に付けるトークン。期限が近ければ更新する */
export async function idToken(force = false): Promise<string> {
  if (!tokens) throw new AuthError('ログインが必要です。');
  if (force || Date.now() > tokens.expiresAt - 60_000) {
    try {
      await refresh();
    } catch (err) {
      signOut();
      throw err;
    }
  }
  return tokens!.idToken;
}

export function signOut(): void {
  const refreshToken = tokens?.refreshToken;
  tokens = null;
  storage.remove(KEY);
  if (refreshToken && config) {
    cognito('RevokeToken', { Token: refreshToken, ClientId: config.clientId }).catch(() => undefined);
  }
}
