import { useState, type FormEvent } from 'react';
import { sendCode, verifyCode } from '../lib/auth';
import { Brand, ErrorNotice, errorText } from './parts';

export default function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [session, setSession] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestCode = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSession(await sendCode(email.trim().toLowerCase()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await verifyCode(email.trim().toLowerCase(), code.trim(), session!);
      onSignedIn();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="center">
      <main className="card stack" style={{ width: '100%', maxWidth: 400, padding: 24 }}>
        <Brand />
        {!session ? (
          <form className="stack" onSubmit={requestCode}>
            <p className="lead">メールアドレスを入力すると、ログイン用のコードが届きます。パスワードは不要です。</p>
            <div className="field">
              <label htmlFor="email">メールアドレス</label>
              <input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <ErrorNotice message={error} />
            <button className="btn primary" disabled={busy || !email}>{busy ? '送信中…' : 'コードを送る'}</button>
          </form>
        ) : (
          <form className="stack" onSubmit={submitCode}>
            <p className="lead">{email} に届いたコードを入力してください。</p>
            <div className="field">
              <label htmlFor="code">コード</label>
              <input
                id="code"
                className="input"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={8}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                style={{ letterSpacing: 4, fontSize: 22 }}
              />
            </div>
            <ErrorNotice message={error} />
            <button className="btn primary" disabled={busy || code.length < 6}>{busy ? '確認中…' : 'ログイン'}</button>
            <button type="button" className="link-btn" onClick={() => { setSession(null); setCode(''); setError(null); }}>
              メールアドレスを入力し直す
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
