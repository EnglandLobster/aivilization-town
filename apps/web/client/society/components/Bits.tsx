/** Small presentational pieces shared by the microscope panels. No state, no data decisions. */
import type { ReactNode } from 'react';

export function Badge({
  tone = 'neutral',
  title,
  children,
}: {
  tone?: 'neutral' | 'ok' | 'warn' | 'error' | 'info' | 'accent';
  title?: string;
  children: ReactNode;
}) {
  return (
    <span className={`soc-badge soc-badge-${tone}`} {...(title ? { title } : {})}>
      {children}
    </span>
  );
}

export function SectionTitle({
  eyebrow,
  title,
  note,
  aside,
}: {
  eyebrow: string;
  title: string;
  note?: string;
  aside?: ReactNode;
}) {
  return (
    <div className="soc-section-title">
      <div>
        <span className="soc-eyebrow">{eyebrow}</span>
        <h3>{title}</h3>
        {note ? <p>{note}</p> : null}
      </div>
      {aside ? <div className="soc-section-aside">{aside}</div> : null}
    </div>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="soc-empty-note">{children}</p>;
}

export function Meter({
  label,
  value,
  max,
  display,
  tone = 'neutral',
}: {
  label: string;
  value: number;
  max: number;
  display: string;
  tone?: 'neutral' | 'good' | 'warn';
}) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 1;
  const clamped = Number.isFinite(value) ? Math.min(safeMax, Math.max(0, value)) : 0;
  return (
    <div className={`soc-meter soc-meter-${tone}`}>
      <div className="soc-meter-head">
        <span>{label}</span>
        <strong>{display}</strong>
      </div>
      <progress max={safeMax} value={clamped} aria-label={label} />
    </div>
  );
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="soc-keyvalue">
      <span>{label}</span>
      <strong>{children}</strong>
    </div>
  );
}
