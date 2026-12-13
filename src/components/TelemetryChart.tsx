import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Eye,
  EyeOff,
  Maximize2,
  Pause,
  Play,
  Pencil,
  Check,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChannelDefinition,
  ChannelStats,
  StreamHealthStats,
  TelemetryFrame,
} from '../types/telemetry';

interface TelemetryChartProps {
  frames: TelemetryFrame[];
  channels: ChannelDefinition[];
  channelStats: Record<string, ChannelStats>;
  streamHealth: StreamHealthStats;
  hilPlantActive?: boolean;
  autoScale: boolean;
  onAutoScaleChange: (val: boolean) => void;
  onToggleChannel: (channelId: string) => void;
  onRenameChannel: (channelId: string, label: string, unit: string) => void;
  onRemoveChannel: (channelId: string) => void;
  onClearBuffer: () => void;
}

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  frames,
  channels,
  channelStats,
  streamHealth,
  hilPlantActive = false,
  autoScale,
  onAutoScaleChange,
  onToggleChannel,
  onRenameChannel,
  onRemoveChannel,
  onClearBuffer,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [windowSeconds, setWindowSeconds] = useState<number>(10);
  const [frozen, setFrozen] = useState<boolean>(false);
  const [manualMin, setManualMin] = useState<number>(-50);
  const [manualMax, setManualMax] = useState<number>(100);
  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const frozenFramesRef = useRef<TelemetryFrame[]>([]);

  useEffect(() => {
    if (!frozen) {
      frozenFramesRef.current = frames;
    }
  }, [frames, frozen]);

  const activeFrames = frozen ? frozenFramesRef.current : frames;
  const visibleChannels = useMemo(
    () => channels.filter((c) => c.visible),
    [channels]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(300, Math.floor(rect.width));
    const height = Math.max(220, Math.floor(rect.height));

    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, width, height);

    const padLeft = 56;
    const padRight = 16;
    const padTop = 16;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    // Filter frames inside windowSeconds
    const latestTs =
      activeFrames.length > 0
        ? activeFrames[activeFrames.length - 1].timestamp
        : Date.now();
    const minTs = latestTs - windowSeconds * 1000;
    const windowFrames = activeFrames.filter((f) => f.timestamp >= minTs);

    // Determine Y bounds
    let yMin = manualMin;
    let yMax = manualMax;

    if (autoScale) {
      let dataMin = Infinity;
      let dataMax = -Infinity;
      for (const frame of windowFrames) {
        for (const ch of visibleChannels) {
          const val = frame.values[ch.key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            if (val < dataMin) dataMin = val;
            if (val > dataMax) dataMax = val;
          }
        }
      }
      if (!Number.isFinite(dataMin) || !Number.isFinite(dataMax)) {
        yMin = -10;
        yMax = 100;
      } else if (Math.abs(dataMax - dataMin) < 1e-4) {
        const margin = Math.max(Math.abs(dataMin) * 0.2, 5);
        yMin = dataMin - margin;
        yMax = dataMax + margin;
      } else {
        const pad = (dataMax - dataMin) * 0.12;
        yMin = dataMin - pad;
        yMax = dataMax + pad;
      }
    }

    if (yMax <= yMin) {
      yMax = yMin + 10;
    }

    // Horizontal & vertical grid lines
    const yTicks = 5;
    ctx.strokeStyle = 'rgba(45, 67, 101, 0.45)';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= yTicks; i++) {
      const frac = i / yTicks;
      const y = padTop + frac * plotH;
      const val = yMax - frac * (yMax - yMin);

      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();

      ctx.fillText(formatAxisNumber(val), padLeft - 8, y);
    }

    // Zero baseline highlight if 0 is within range
    if (yMin < 0 && yMax > 0) {
      const zeroY = padTop + ((yMax - 0) / (yMax - yMin)) * plotH;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(padLeft, zeroY);
      ctx.lineTo(width - padRight, zeroY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Vertical time grid lines
    const xTicks = 5;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= xTicks; i++) {
      const frac = i / xTicks;
      const x = padLeft + frac * plotW;
      ctx.strokeStyle = 'rgba(45, 67, 101, 0.35)';
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();

      const secAgo = Math.round((1 - frac) * windowSeconds);
      ctx.fillStyle = '#64748b';
      ctx.fillText(secAgo === 0 ? 'now' : `-${secAgo}s`, x, padTop + plotH + 7);
    }

    // Plot area border
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
    ctx.strokeRect(padLeft, padTop, plotW, plotH);

    // Draw dropout vertical markers
    for (const frame of windowFrames) {
      if (frame.droppedBefore) {
        const x =
          padLeft +
          ((frame.timestamp - minTs) / (windowSeconds * 1000)) * plotW;
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();
      }
    }

    // Draw each visible channel trace
    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    for (const ch of visibleChannels) {
      ctx.strokeStyle = ch.color;
      ctx.lineWidth = 1.9;
      ctx.lineJoin = 'round';
      ctx.beginPath();

      let started = false;
      let lastX = 0;
      let lastY = 0;

      for (const frame of windowFrames) {
        const val = frame.values[ch.key];
        if (typeof val !== 'number' || !Number.isFinite(val)) continue;

        const x =
          padLeft +
          ((frame.timestamp - minTs) / (windowSeconds * 1000)) * plotW;
        const y = padTop + ((yMax - val) / (yMax - yMin)) * plotH;

        if (!started || frame.droppedBefore) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
        lastX = x;
        lastY = y;
      }
      ctx.stroke();

      // Highlight latest sample dot
      if (started) {
        ctx.fillStyle = ch.color;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    if (windowFrames.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'Waiting for telemetry frames — start Simulator, connect Web Serial, or inject a sample line.',
        padLeft + plotW / 2,
        padTop + plotH / 2
      );
    }

    ctx.restore();
  }, [activeFrames, visibleChannels, windowSeconds, autoScale, manualMin, manualMax]);

  const startEditing = (ch: ChannelDefinition) => {
    setEditingChannelId(ch.id);
    setEditLabel(ch.label);
    setEditUnit(ch.unit);
  };

  const commitEdit = () => {
    if (editingChannelId) {
      onRenameChannel(
        editingChannelId,
        editLabel.trim() || 'Channel',
        editUnit.trim() || 'u'
      );
      setEditingChannelId(null);
    }
  };

  return (
    <div className="bench-panel p-4 flex flex-col gap-3">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">
                Multi-Channel Telemetry Oscilloscope
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-mono border ${
                  hilPlantActive
                    ? 'bg-violet-500/20 text-violet-200 border-violet-400/45'
                    : streamHealth.parserMode === 'universal-fallback'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                }`}
              >
                {hilPlantActive
                  ? `DIGITAL TO ANALOG PLANT (${streamHealth.lastDetectedFormat})`
                  : streamHealth.parserMode === 'universal-fallback'
                    ? `Universal Parser (${streamHealth.lastDetectedFormat})`
                    : `Preset Stream (${streamHealth.lastDetectedFormat})`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400 mt-0.5">
              <span title="Number of sensor readings arriving each second">
                Rate: {streamHealth.sampleRateHz.toFixed(1)} Hz
              </span>
              <span title="Timing Jitter (Loop Delay Consistency): Lower ms means more predictable loop timing">
                Loop Delay Consistency (Jitter): {streamHealth.jitterMs.toFixed(1)} ms
              </span>
              <span
                title="Percentage of expected sensor packets that went missing"
                className={
                  streamHealth.dropoutPercent > 2
                    ? 'text-rose-400'
                    : 'text-slate-400'
                }
              >
                Dropout: {streamHealth.dropoutPercent.toFixed(1)}% (
                {streamHealth.droppedFrames})
              </span>
              <span title="Total parsed telemetry frames in this session">
                Frames: {streamHealth.totalFrames}
              </span>
            </div>
          </div>
        </div>

        {/* Plot toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-bench-700 bg-bench-950 p-0.5 text-[11px] font-mono">
            {[5, 10, 20].map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setWindowSeconds(sec)}
                className={`px-2 py-1 rounded-md transition ${
                  windowSeconds === sec
                    ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onAutoScaleChange(!autoScale)}
            className={`bench-btn text-[11px] border ${
              autoScale
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                : 'bg-bench-800 text-slate-300 border-bench-700'
            }`}
            title="Auto-scale Y axis to active visible signals"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Auto-Scale
          </button>

          {!autoScale && (
            <div className="flex items-center gap-1 text-[11px] font-mono">
              <input
                type="number"
                value={manualMin}
                onChange={(e) => setManualMin(Number(e.target.value))}
                className="bench-input w-16 py-1 text-[11px]"
                aria-label="Manual Y Min"
              />
              <span className="text-slate-500">to</span>
              <input
                type="number"
                value={manualMax}
                onChange={(e) => setManualMax(Number(e.target.value))}
                className="bench-input w-16 py-1 text-[11px]"
                aria-label="Manual Y Max"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => setFrozen((prev) => !prev)}
            className={`bench-btn text-[11px] border ${
              frozen
                ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                : 'bg-bench-800 text-slate-200 border-bench-700 hover:bg-bench-700'
            }`}
          >
            {frozen ? (
              <>
                <Play className="h-3.5 w-3.5" /> Resume View
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5" /> Freeze View
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClearBuffer}
            className="bench-btn-secondary px-2"
            title="Clear buffered trace"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Oscilloscope Canvas */}
      <div className="relative h-64 sm:h-72 w-full rounded-lg overflow-hidden border border-bench-700/80 bg-bench-950">
        <canvas ref={canvasRef} className="h-full w-full block" />
        {frozen && (
          <div className="absolute top-2.5 right-3 rounded bg-amber-500/20 border border-amber-400/40 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-amber-200">
            Trace Frozen
          </div>
        )}
      </div>

      {/* Channel Stats & Inline Renaming Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
        {channels.map((ch) => {
          const stats = channelStats[ch.id];
          const isEditing = editingChannelId === ch.id;

          return (
            <div
              key={ch.id}
              className={`rounded-lg border px-3 py-2 transition ${
                ch.visible
                  ? 'bg-bench-950/90 border-bench-700/80'
                  : 'bg-bench-950/40 border-bench-800/70 opacity-60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: ch.color }}
                  />
                  {isEditing ? (
                    <div className="flex items-center gap-1 min-w-0">
                      <input
                        type="text"
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitEdit();
                        }}
                        className="bench-input py-0.5 px-1.5 text-[11px] w-24"
                        autoFocus
                      />
                      <input
                        type="text"
                        value={editUnit}
                        onChange={(e) => setEditUnit(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitEdit();
                        }}
                        placeholder="unit"
                        className="bench-input py-0.5 px-1.5 text-[11px] w-12"
                      />
                      <button
                        type="button"
                        onClick={commitEdit}
                        className="text-emerald-400 hover:text-emerald-300 p-0.5"
                        title="Save channel name"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-medium text-slate-100 truncate">
                        {ch.label}
                      </span>
                      {ch.autoCreated && (
                        <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[9px] font-mono text-amber-300">
                          auto
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {!isEditing && (
                    <button
                      type="button"
                      onClick={() => startEditing(ch)}
                      className="text-slate-500 hover:text-slate-200 p-0.5"
                      title="Rename channel or edit unit"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleChannel(ch.id)}
                    className="text-slate-400 hover:text-slate-100 p-0.5"
                    title={ch.visible ? 'Hide trace' : 'Show trace'}
                  >
                    {ch.visible ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveChannel(ch.id)}
                    className="text-slate-500 hover:text-rose-400 p-0.5"
                    title="Remove channel card"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <div className="font-mono text-base font-semibold text-slate-50">
                  {stats ? stats.current.toFixed(2) : '—'}{' '}
                  <span className="text-[11px] font-normal text-slate-400">
                    {ch.unit}
                  </span>
                </div>
                <div className="font-mono text-[10px] text-slate-400 flex items-center gap-2">
                  <span title="Lowest value in recent window">
                    min {stats ? stats.min.toFixed(1) : '—'}
                  </span>
                  <span title="Highest value in recent window">
                    max {stats ? stats.max.toFixed(1) : '—'}
                  </span>
                  <span
                    className="text-cyan-300/90"
                    title="Signal Noise / Sample-to-Sample Wobble (RMS Jitter)"
                  >
                    noise {stats ? stats.jitter.toFixed(2) : '—'}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

function formatAxisNumber(val: number): string {
  if (Math.abs(val) >= 1000) return val.toFixed(0);
  if (Math.abs(val) >= 100) return val.toFixed(0);
  if (Math.abs(val) >= 10) return val.toFixed(1);
  return val.toFixed(2);
}
