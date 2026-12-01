import { DEMO_PERSONAS, demoSignIn } from '../lib/demoApi';
import { Brand } from './parts';

/** デモ版だけに出る帯。見本データであることと、再読み込みで戻ることを常に示す */
export function DemoBanner() {
  return (
    <div
      role="note"
      className="no-print"
      style={{
        background: '#1d2125',
        color: '#fff',
        fontSize: 12,
        lineHeight: 1.6,
        padding: '6px 16px',
        textAlign: 'center',
      }}
    >
      デモ版 · 架空の見本データで動いています。入力した内容はこのブラウザの中だけに残り、再読み込みすると元に戻ります。
    </div>
  );
}

/** デモ版のログイン画面。本番のメールのコードの代わりに、立場を選んで入る */
export default function DemoLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const enter = (userId: string) => {
    demoSignIn(userId);
    onSignedIn();
  };

  return (
    <div className="center">
      <main className="card stack" style={{ width: '100%', maxWidth: 460, padding: 24 }}>
        <Brand />
        <p className="lead">
          顧客と一緒に業務を棚卸しし、自動化の候補を選ぶためのツールです。試したい立場を選んでください。
        </p>
        <div className="stack">
          {DEMO_PERSONAS.map((p) => (
            <button key={p.userId} className="task-card" onClick={() => enter(p.userId)}>
              <div style={{ flex: 1 }}>
                <div className="name">{p.label}</div>
                <div className="meta" style={{ marginTop: 4, lineHeight: 1.6 }}>{p.description}</div>
              </div>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8a9096" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </button>
          ))}
        </div>
        <p className="hint" style={{ lineHeight: 1.7 }}>
          本番では、メールアドレスに届くコードでログインします(パスワードは不要、招待した人だけが使えます)。
          担当者の画面はスマホでの操作を想定しています。
        </p>
      </main>
    </div>
  );
}
