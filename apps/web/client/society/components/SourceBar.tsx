/**
 * Source controls: three load modes, the observer token, and a local fixture picker.
 *
 * Nothing here writes to the town. The token is a bearer credential for GET-only observer routes;
 * it is kept in session storage and never placed in a URL. The fixture picker reads a file the
 * viewer chooses, which is what makes offline preview possible without a server.
 */
import { useRef, useState } from 'react';
import type { SocietySnapshot } from '../store';
import { SOCIETY_SOURCE_MODES } from '../model';
import type { SocietyActions } from '../store';
import { Badge } from './Bits';

const MODE_LABELS: Record<(typeof SOCIETY_SOURCE_MODES)[number], string> = {
  live: '实时',
  replay: '回放',
  fixture: '离线',
};

const EVIDENCE_LABELS: Record<string, { label: string; tone: 'neutral' | 'ok' | 'warn' | 'info' }> =
  {
    'scripted-fixture': { label: '脚本夹具', tone: 'info' },
    'scripted-town': { label: '脚本镇', tone: 'info' },
    'live-town': { label: '真实镇', tone: 'ok' },
    replay: { label: '回放', tone: 'neutral' },
  };

export type SourceBarProps = {
  readonly snapshot: SocietySnapshot;
  readonly actions: Pick<SocietyActions, 'setMode' | 'setToken' | 'loadFixtureText' | 'refresh'>;
};

export function SourceBar({ snapshot, actions }: SourceBarProps) {
  const [token, setToken] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const evidence = snapshot.document
    ? (EVIDENCE_LABELS[snapshot.document.meta.evidence] ?? {
        label: snapshot.document.meta.evidence,
        tone: 'neutral' as const,
      })
    : null;
  return (
    <div className="soc-source">
      <div className="soc-modes" role="group" aria-label="数据来源模式">
        {SOCIETY_SOURCE_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={snapshot.mode === mode}
            className={snapshot.mode === mode ? 'active' : ''}
            onClick={() => actions.setMode(mode)}
          >
            {MODE_LABELS[mode]}
          </button>
        ))}
      </div>
      {snapshot.mode === 'fixture' ? (
        <>
          <input
            ref={fileRef}
            className="soc-file-input"
            type="file"
            accept="application/json,.json"
            aria-label="选择 society-observation-v1 JSON"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (!file) return;
              void file.text().then((text) => actions.loadFixtureText(text, file.name));
              event.currentTarget.value = '';
            }}
          />
          <button
            type="button"
            className="soc-source-button"
            onClick={() => fileRef.current?.click()}
          >
            选择 JSON
          </button>
        </>
      ) : (
        <form
          className="soc-token"
          onSubmit={(event) => {
            event.preventDefault();
            actions.setToken(token);
            setToken('');
          }}
        >
          <label>
            <span>观察者凭据</span>
            <input
              type="password"
              name="observer-token"
              autoComplete="off"
              placeholder={snapshot.tokenSet ? '已保存 · 留空沿用' : 'observer token'}
              value={token}
              onChange={(event) => setToken(event.currentTarget.value)}
            />
          </label>
          <button type="submit" className="soc-source-button">
            应用
          </button>
        </form>
      )}
      <div className="soc-source-status">
        <span className={`soc-status soc-status-${snapshot.status}`}>
          <i />
          {snapshot.status === 'ready'
            ? '已连接'
            : snapshot.status === 'error'
              ? '加载失败'
              : snapshot.loading
                ? '连接中'
                : '待命'}
        </span>
        {evidence ? <Badge tone={evidence.tone}>{evidence.label}</Badge> : null}
        <button
          type="button"
          className="soc-refresh"
          aria-label="重新加载观察文档"
          onClick={() => void actions.refresh()}
          disabled={snapshot.loading}
        >
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      <p className="soc-source-detail" title={snapshot.sourceDetail}>
        {snapshot.sourceLabel} · <code>{snapshot.sourceDetail}</code>
      </p>
    </div>
  );
}
