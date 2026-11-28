import type { ReactNode } from 'react';

export function Brand({ sub }: { sub?: string }) {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round">
          <path d="M4 6h16M4 12h10M4 18h6" />
        </svg>
      </span>
      <span>業務棚卸し</span>
      {sub && <span className="topbar-org">{sub}</span>}
    </div>
  );
}

export function Check() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12l5 5L20 7" />
    </svg>
  );
}

export function ErrorNotice({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="notice error" role="alert">{message}</p>;
}

export function Chips<T extends string>({
  options,
  selected,
  onToggle,
  variant,
}: {
  options: { id: T; label: string }[];
  selected: T[];
  onToggle: (id: T) => void;
  variant?: 'soft' | 'warn';
}) {
  return (
    <div className="chips">
      {options.map((o) => {
        const on = selected.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            className={`chip ${variant ?? ''}`}
            aria-pressed={on}
            onClick={() => onToggle(o.id)}
          >
            {on && variant && <Check />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 17 }}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : '処理に失敗しました。';
}
