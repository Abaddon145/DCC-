import { useState } from "react";
import { Bookmark, Maximize, Pause, Play, Repeat, StepBack, StepForward, Volume2, VolumeX } from "lucide-react";
import type { PlaybackAction, PlaybackSnapshot } from "./types";

export function learningTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 3600) ? `${Math.floor(seconds / 3600)}:` : ""}${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export interface TimelineChapterMarker {
  startMs: number;
  title: string;
}

export interface TimelineBookmarkMarker {
  id: string;
  timeMs: number;
  label: string;
}

const QUICK_RATES = [0.75, 1, 1.25, 1.5, 2];

export function LearningControls({
  snapshot,
  onAction,
  disabled,
  chapters = [],
  bookmarks = [],
  onAddBookmark,
}: {
  snapshot: PlaybackSnapshot;
  onAction: (action: PlaybackAction) => void;
  disabled: boolean;
  chapters?: TimelineChapterMarker[];
  bookmarks?: TimelineBookmarkMarker[];
  onAddBookmark?: () => void;
}) {
  const [seek, setSeek] = useState("");
  const [delay, setDelay] = useState("0");
  const [a, setA] = useState<number | null>(null);
  const [loopActive, setLoopActive] = useState(false);
  const duration = snapshot.durationMs || 0;

  return (
    <div className="learning-controls">
      <div className="learning-timeline-wrap">
        {duration > 0 && (chapters.length > 0 || bookmarks.length > 0) && (
          <div className="learning-timeline-markers" aria-label="章节与书签刻度">
            {chapters.map((ch, idx) => {
              const pct = Math.max(0, Math.min(100, (ch.startMs / duration) * 100));
              return (
                <button
                  key={`ch-${idx}-${ch.startMs}`}
                  type="button"
                  className="timeline-marker is-chapter"
                  style={{ left: `${pct}%` }}
                  title={`章节：${ch.title} (${learningTime(ch.startMs)})`}
                  onClick={() => onAction({ type: "seek", positionMs: ch.startMs })}
                />
              );
            })}
            {bookmarks.map((bm) => {
              const pct = Math.max(0, Math.min(100, (bm.timeMs / duration) * 100));
              return (
                <button
                  key={bm.id}
                  type="button"
                  className="timeline-marker is-bookmark"
                  style={{ left: `${pct}%` }}
                  title={`书签：${bm.label} (${learningTime(bm.timeMs)})`}
                  onClick={() => onAction({ type: "seek", positionMs: bm.timeMs })}
                />
              );
            })}
          </div>
        )}
        <div className="learning-timeline">
          <output>{learningTime(snapshot.positionMs)}</output>
          <input
            aria-label="播放进度"
            type="range"
            min={0}
            max={duration}
            value={Math.min(snapshot.positionMs, duration)}
            disabled={disabled || !snapshot.durationMs}
            onChange={(event) => onAction({ type: "seek", positionMs: Number(event.target.value) })}
          />
          <output>{snapshot.durationMs == null ? "未知时长" : learningTime(snapshot.durationMs)}</output>
        </div>
      </div>

      <div className="learning-control-row">
        <button
          className="primary-button"
          disabled={disabled}
          onClick={() => onAction({ type: "pause", paused: !snapshot.paused })}
          aria-label={snapshot.paused ? "播放" : "暂停"}
        >
          {snapshot.paused ? <Play size={16} /> : <Pause size={16} />}
        </button>
        <button
          className="secondary-button"
          title="后退一帧"
          disabled={disabled}
          onClick={() => onAction({ type: "frameStep", direction: "backward" })}
        >
          <StepBack size={16} />
        </button>
        <button
          className="secondary-button"
          title="前进一帧"
          disabled={disabled}
          onClick={() => onAction({ type: "frameStep", direction: "forward" })}
        >
          <StepForward size={16} />
        </button>

        <div className="learning-quick-rates" role="group" aria-label="快捷倍速">
          {QUICK_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              className={`learning-rate-pill ${snapshot.rate === rate ? "active" : ""}`}
              disabled={disabled}
              onClick={() => onAction({ type: "rate", rate })}
            >
              {rate}×
            </button>
          ))}
        </div>

        <label>
          速率
          <select
            aria-label="播放速率"
            value={snapshot.rate}
            disabled={disabled}
            onChange={(event) => onAction({ type: "rate", rate: Number(event.target.value) })}
          >
            {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((rate) => (
              <option key={rate} value={rate}>
                {rate}×
              </option>
            ))}
          </select>
        </label>

        <div className="learning-ab-inline" role="group" aria-label="A-B 复读循环">
          <button
            type="button"
            className={`secondary-button ${a != null ? "active" : ""}`}
            style={{ height: 30, padding: "0 8px", fontSize: 11.5 }}
            disabled={disabled || !snapshot.durationMs}
            title="标记复读起点 A"
            onClick={() => setA(snapshot.positionMs)}
          >
            <Repeat size={13} />
            {a != null ? `A ${learningTime(a)}` : "设 A"}
          </button>
          {a != null && (
            <button
              type="button"
              className={`secondary-button ${loopActive ? "active" : ""}`}
              style={{ height: 30, padding: "0 8px", fontSize: 11.5 }}
              disabled={disabled || snapshot.durationMs == null || snapshot.positionMs <= a}
              title="标记复读终点 B 并开始循环"
              onClick={() => {
                onAction({ type: "abLoop", aMs: a, bMs: snapshot.positionMs });
                setLoopActive(true);
              }}
            >
              B 循环
            </button>
          )}
          {(a != null || loopActive) && (
            <button
              type="button"
              className="secondary-button"
              style={{ height: 30, padding: "0 8px", fontSize: 11.5 }}
              disabled={disabled}
              onClick={() => {
                setA(null);
                setLoopActive(false);
                onAction({ type: "clearAbLoop" });
              }}
            >
              清除
            </button>
          )}
        </div>

        {onAddBookmark && (
          <button
            type="button"
            className="secondary-button"
            style={{ height: 30, padding: "0 9px", fontSize: 11.5 }}
            disabled={disabled}
            title="在当前时间打点书签 (M)"
            onClick={onAddBookmark}
          >
            <Bookmark size={13} />
            书签
          </button>
        )}

        <button
          className="secondary-button"
          aria-label={snapshot.muted ? "取消静音" : "静音"}
          disabled={disabled}
          onClick={() => onAction({ type: "mute", muted: !snapshot.muted })}
        >
          {snapshot.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
        <input
          aria-label="音量"
          type="range"
          min={0}
          max={100}
          value={snapshot.volume}
          disabled={disabled}
          onChange={(event) => onAction({ type: "volume", volume: Number(event.target.value) })}
        />
        <output>{snapshot.volume}%</output>
        <button
          className="secondary-button"
          aria-label={snapshot.fullscreen ? "退出全屏" : "全屏"}
          disabled={disabled}
          onClick={() => onAction({ type: "fullscreen", enabled: !snapshot.fullscreen })}
        >
          <Maximize size={16} /> F11
        </button>
      </div>

      <details className="learning-advanced">
        <summary>精确控制 · 音轨与字幕</summary>
        <div className="learning-advanced-grid">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const value = Number(seek);
              if (
                seek.trim() &&
                Number.isFinite(value) &&
                value >= 0 &&
                (!snapshot.durationMs || value * 1000 <= snapshot.durationMs)
              ) {
                onAction({ type: "seek", positionMs: Math.round(value * 1000) });
              }
            }}
          >
            <label>
              精确跳转（秒）
              <input
                aria-label="精确跳转（秒）"
                type="number"
                min={0}
                step="0.001"
                value={seek}
                onChange={(event) => setSeek(event.target.value)}
              />
            </label>
            <button className="secondary-button" disabled={disabled}>
              跳转
            </button>
          </form>
          <label>
            画面比例
            <select
              disabled={disabled}
              defaultValue="source"
              onChange={(event) =>
                onAction({ type: "aspect", ratio: event.target.value as "source" | "16:9" | "4:3" | "fill" })
              }
            >
              <option value="source">原始比例</option>
              <option>16:9</option>
              <option>4:3</option>
              <option value="fill">填满</option>
            </select>
          </label>
          {(["audio", "sub"] as const).map((kind) => (
            <label key={kind}>
              {kind === "audio" ? "音轨" : "字幕"}
              <select
                aria-label={kind === "audio" ? "音轨" : "字幕"}
                disabled={disabled}
                value={(kind === "audio" ? snapshot.audioId : snapshot.subtitleId) ?? "none"}
                onChange={(event) =>
                  onAction({
                    type: kind === "audio" ? "audio" : "subtitle",
                    trackId: event.target.value === "none" ? null : Number(event.target.value),
                  })
                }
              >
                <option value="none">关闭</option>
                {snapshot.tracks
                  .filter((track) => track.kind === kind)
                  .map((track) => (
                    <option key={track.id} value={track.id}>
                      {track.label}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const delayMs = Number(delay);
              if (delay.trim() && Number.isInteger(delayMs) && Math.abs(delayMs) <= 600000) {
                onAction({ type: "subtitleDelay", delayMs });
              }
            }}
          >
            <label>
              字幕延迟（毫秒）
              <input
                type="number"
                min={-600000}
                max={600000}
                step={100}
                value={delay}
                onChange={(event) => setDelay(event.target.value)}
              />
            </label>
            <button className="secondary-button" disabled={disabled}>
              应用延迟
            </button>
          </form>
          <div className="learning-loop">
            <button
              className="secondary-button"
              disabled={disabled || !snapshot.durationMs}
              onClick={() => setA(snapshot.positionMs)}
            >
              标记 A{a != null ? ` · ${learningTime(a)}` : ""}
            </button>
            <button
              className="secondary-button"
              disabled={disabled || a == null || snapshot.durationMs == null || snapshot.positionMs <= a}
              onClick={() => {
                if (a != null) {
                  onAction({ type: "abLoop", aMs: a, bMs: snapshot.positionMs });
                  setLoopActive(true);
                }
              }}
            >
              标记 B 并循环
            </button>
            <button
              className="secondary-button"
              disabled={disabled}
              onClick={() => {
                setA(null);
                setLoopActive(false);
                onAction({ type: "clearAbLoop" });
              }}
            >
              清除循环
            </button>
          </div>
        </div>
      </details>
    </div>
  );
}
