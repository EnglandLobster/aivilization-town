/**
 * `/ui/society?civ=1` (W5.F, RFC W5 §5): the multi-town comparison, mounted by the society app.
 * One same-origin GET of `/api/civ/observe` (`&scorecard=1` when the page asks for it) with the
 * observer bearer token the society view already keeps in session storage; nothing is written and
 * no other host is ever asked.
 */
import { useEffect, useState } from 'react';
import { readSourceConfig } from '../source';
import { CivView } from './CivView';
import type { CivObservationDocument } from './model';

type CivAppState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly document: CivObservationDocument }
  | { readonly status: 'error'; readonly error: string };

export function civObserveUrl(search: string): string {
  return new URLSearchParams(search).get('scorecard') === '1'
    ? '/api/civ/observe?scorecard=1'
    : '/api/civ/observe';
}

export function CivApp() {
  const [state, setState] = useState<CivAppState>({ status: 'loading' });
  useEffect(() => {
    const { config } = readSourceConfig(new URL(window.location.href), window.sessionStorage);
    const controller = new AbortController();
    fetch(civObserveUrl(window.location.search), {
      headers: { authorization: `Bearer ${config.token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json()) as unknown;
        if (!response.ok)
          throw new Error((body as { error?: string }).error ?? response.statusText);
        setState({ status: 'ready', document: body as CivObservationDocument });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState({
            status: 'error',
            error: error instanceof Error ? error.message : String(error),
          });
      });
    return () => controller.abort();
  }, []);
  if (state.status === 'loading') return <p className="civ-status">读取文明观察…</p>;
  if (state.status === 'error') return <p className="civ-status">文明观察不可用：{state.error}</p>;
  return <CivView document={state.document} />;
}
