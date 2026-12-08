/**
 * Bottom replay bar. Playback only moves the viewer's cursor over committed keyframes; the town's
 * simulation clock is never advanced from here. Scrubbing is indexed by commit, so "drag to commit
 * 57" means exactly the keyframe recorded at commit 57.
 */
import type { SocietyCursor, SocietyFrame, SocietySourceMode } from '../model';
import { simClock } from '../logic/format';
import type { SocietyActions } from '../store';
import { SOCIETY_SPEEDS } from '../store';

export type TimelineProps = {
  readonly frames: readonly SocietyFrame[];
  readonly cursor: SocietyCursor | null;
  readonly cursorAt: number;
  readonly playing: boolean;
  readonly speed: number;
  readonly loop: boolean;
  readonly mode: SocietySourceMode;
  readonly actions: Pick<
    SocietyActions,
    'setCursorIndex' | 'setPlaying' | 'setSpeed' | 'toggleLoop'
  >;
};

function tickSample(frames: readonly SocietyFrame[]): number[] {
  const limit = 32;
  if (frames.length <= limit) return frames.map((_, index) => index);
  const step = Math.ceil(frames.length / limit);
  const indices: number[] = [];
  for (let index = 0; index < frames.length; index += step) indices.push(index);
  if (indices[indices.length - 1] !== frames.length - 1) indices.push(frames.length - 1);
  return indices;
}

export function Timeline({
  frames,
  cursor,
  cursorAt,
  playing,
  speed,
  loop,
  mode,
  actions,
}: TimelineProps) {
  const lastIndex = frames.length - 1;
  const index = cursor?.index ?? 0;
  const frame = frames[index];
  const disabled = frames.length < 2;
  const live = mode === 'live';
  return (
    <section className="soc-timeline" aria-label="回放时间轴">
      <div className="soc-timeline-controls">
        <button
          type="button"
          className="soc-play"
          aria-label={playing ? '暂停回放' : '播放回放'}
          aria-pressed={playing}
          disabled={disabled}
          onClick={() => actions.setPlaying(!playing)}
        >
          <span className={`soc-play-icon ${playing ? 'soc-play-pause' : 'soc-play-triangle'}`} />
          {playing ? '暂停' : '播放'}
        </button>
        <div className="soc-speeds" role="group" aria-label="播放倍速">
          {SOCIETY_SPEEDS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={speed === value}
              className={speed === value ? 'active' : ''}
              onClick={() => actions.setSpeed(value)}
            >
              {value}×
            </button>
          ))}
        </div>
        <button
          type="button"
          className="soc-loop"
          aria-pressed={loop}
          onClick={() => actions.toggleLoop()}
          title="到达末尾后回到第一帧"
        >
          循环
        </button>
      </div>
      <div className="soc-timeline-track">
        <div className="soc-timeline-meta">
          <span className="soc-timeline-clock">{simClock(cursorAt).label}</span>
          <span>提交 #{frame ? frame.commit : '—'}</span>
          <span>
            关键帧 {frames.length === 0 ? 0 : index + 1}/{frames.length}
          </span>
          <span className="soc-timeline-mode">{live ? '实时 · 仅最新关键帧' : '按提交序回放'}</span>
        </div>
        <input
          className="soc-scrub"
          type="range"
          min={0}
          max={Math.max(0, lastIndex)}
          step={1}
          value={Math.max(0, Math.min(lastIndex, index))}
          disabled={disabled}
          aria-label="拖动到任意关键帧"
          onChange={(event) => actions.setCursorIndex(Number(event.currentTarget.value))}
        />
        <div className="soc-ticks" aria-hidden="true">
          {tickSample(frames).map((tick) => (
            <button
              key={tick}
              type="button"
              tabIndex={-1}
              className={tick === index ? 'active' : ''}
              title={`提交 #${frames[tick]?.commit ?? '—'} · ${simClock(frames[tick]?.at ?? 0).short}`}
              onClick={() => actions.setCursorIndex(tick)}
            />
          ))}
        </div>
      </div>
      <div className="soc-timeline-readout">
        <span>
          <small>倍速语义</small>1× = 1 模拟小时 / 秒
        </span>
        <span>
          <small>当前</small>
          {playing ? '播放中' : disabled ? '单帧' : '暂停'}
        </span>
      </div>
    </section>
  );
}
