import React, { useEffect, useRef, useState } from 'react';
import { Sliders, RotateCcw, Zap, ChevronDown, ChevronUp } from 'lucide-react';
import type {
  ChannelDefinition,
  ControlLoopConfig,
  ControlLoopSample,
  ControlStabilityMetrics,
} from '../types/telemetry';

interface ControlLoopPanelProps {
  channels: ChannelDefinition[];
  config: ControlLoopConfig;
  history: ControlLoopSample[];
  metrics: ControlStabilityMetrics;
  sourceMode: 'simulator' | 'serial';
  closedLoopFeedback: boolean;
  hilPlantActive?: boolean;
  onChangeConfig: (patch: Partial<ControlLoopConfig>) => void;
  onResetLoop: () => void;
  onTriggerBump: () => void;
}

export const ControlLoopPanel: React.FC<ControlLoopPanelProps> = ({
  channels,
  config,
  history,
  metrics,
  sourceMode,
  closedLoopFeedback,
  hilPlantActive = false,
  onChangeConfig,
  onResetLoop,
  onTriggerBump,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [showAdvancedLoop, setShowAdvancedLoop] = useState(false);
  const latest = history.length > 0 ? history[history.length - 1] : null;
  const targetChannel = channels.find((c) => c.id === config.targetChannelId);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(260, Math.floor(rect.width));
    const height = Math.max(150, Math.floor(rect.height));

    if (
      canvas.width !== Math.floor(width * dpr) ||
      canvas.height !== Math.floor(height * dpr)
    ) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, width, height);

    const padLeft = 44;
    const padRight = 40;
    const padTop = 14;
    const padBottom = 20;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const samples = history.slice(-140);
    if (samples.length < 2) {
      ctx.fillStyle = '#64748b';
      ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Awaiting control loop samples...', width / 2, height / 2);
      ctx.restore();
      return;
    }

    // Left axis: Process Variable & Setpoint
    let pvMin = Infinity;
    let pvMax = -Infinity;
    for (const s of samples) {
      pvMin = Math.min(pvMin, s.processVariable, s.setpoint);
      pvMax = Math.max(pvMax, s.processVariable, s.setpoint);
    }
    const pvSpan = Math.max(pvMax - pvMin, 8);
    pvMin -= pvSpan * 0.15;
    pvMax += pvSpan * 0.15;

    // Right axis: Actuator Output
    const outMin = Math.min(config.outputMin, -1);
    const outMax = Math.max(config.outputMax, 1);

    // Subtle horizontal grid
    ctx.strokeStyle = 'rgba(45, 67, 101, 0.4)';
    ctx.lineWidth = 1;
    ctx.font = '9px "JetBrains Mono", monospace';
    for (let i = 0; i <= 4; i++) {
      const frac = i / 4;
      const y = padTop + frac * plotH;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      // Left axis label (PV)
      ctx.fillStyle = '#38bdf8';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const pvVal = pvMax - frac * (pvMax - pvMin);
      ctx.fillText(pvVal.toFixed(1), padLeft - 5, y);

      // Right axis label (Output)
      ctx.fillStyle = '#34d399';
      ctx.textAlign = 'left';
      const outVal = outMax - frac * (outMax - outMin);
      ctx.fillText(outVal.toFixed(0), padLeft + plotW + 5, y);
    }

    // Setpoint trace (dashed amber)
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    samples.forEach((s, i) => {
      const x = padLeft + (i / (samples.length - 1)) * plotW;
      const y = padTop + ((pvMax - s.setpoint) / (pvMax - pvMin)) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Actuator output trace (emerald, rose dots when saturated)
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    samples.forEach((s, i) => {
      const x = padLeft + (i / (samples.length - 1)) * plotW;
      const y = padTop + ((outMax - s.output) / (outMax - outMin)) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Process Variable trace (bright cyan)
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2;
    ctx.beginPath();
    samples.forEach((s, i) => {
      const x = padLeft + (i / (samples.length - 1)) * plotW;
      const y = padTop + ((pvMax - s.processVariable) / (pvMax - pvMin)) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Legend footer
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#22d3ee';
    ctx.fillText('■ PV', padLeft, height - 3);
    ctx.fillStyle = '#f59e0b';
    ctx.fillText('--- Setpoint', padLeft + 44, height - 3);
    ctx.fillStyle = '#34d399';
    ctx.fillText('■ Actuator Out', padLeft + 130, height - 3);

    ctx.restore();
  }, [history, config.outputMin, config.outputMax]);

  const statusTone: Record<ControlStabilityMetrics['stabilityStatus'], string> = {
    stable: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
    underdamped: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
    oscillating: 'bg-rose-500/15 text-rose-300 border-rose-400/40',
    saturated: 'bg-rose-500/20 text-rose-200 border-rose-400/50',
    idle: 'bg-slate-700/30 text-slate-300 border-slate-600/50',
  };

  const maxTermAbs = Math.max(
    1,
    Math.abs(latest?.pTerm ?? 0),
    Math.abs(latest?.iTerm ?? 0),
    Math.abs(latest?.dTerm ?? 0),
    Math.abs(config.outputMax) * 0.5
  );

  return (
    <div className="bench-panel p-4 flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
            <Sliders className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">
                Control-Loop & PID Tuner
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-mono uppercase border ${statusTone[metrics.stabilityStatus]}`}
              >
                {metrics.stabilityStatus}
              </span>
              {hilPlantActive && (
                <span className="rounded-full bg-violet-500/20 border border-violet-400/45 px-2 py-0.5 text-[10px] font-mono uppercase text-violet-200">
                  DIGITAL TO ANALOG PLANT
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              {hilPlantActive && closedLoopFeedback
                ? 'Digital to Analog Plant simulation active alongside live USB serial: gains directly steer the closed-loop plant.'
                : sourceMode === 'simulator' && closedLoopFeedback
                  ? 'Closed-loop feedback active: gains directly steer the simulated plant.'
                  : 'Live open-loop shadow calculation against incoming sensor channel.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-bench-700 bg-bench-950 p-0.5 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => onChangeConfig({ mode: 'pid' })}
              className={`px-2.5 py-1 rounded-md transition ${
                config.mode === 'pid'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              PID
            </button>
            <button
              type="button"
              onClick={() => onChangeConfig({ mode: 'threshold' })}
              className={`px-2.5 py-1 rounded-md transition ${
                config.mode === 'threshold'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Threshold
            </button>
          </div>

          {(sourceMode === 'simulator' || hilPlantActive) && (
            <button
              type="button"
              onClick={onTriggerBump}
              className="bench-btn-secondary text-amber-300 border-amber-500/30"
              title="Inject a step disturbance into the active plant"
            >
              <Zap className="h-3.5 w-3.5" /> Step Bump
            </button>
          )}
          <button
            type="button"
            onClick={onResetLoop}
            className="bench-btn-secondary px-2"
            title="Reset PID integrator & response history"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Response Canvas */}
      <div className="h-44 w-full rounded-lg overflow-hidden border border-bench-700/80 bg-bench-950">
        <canvas ref={canvasRef} className="h-full w-full block" />
      </div>

      {/* Target channel & Setpoint */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label
          className="flex flex-col gap-1 text-[11px] text-slate-400"
          title="The live sensor reading your controller is trying to steer toward the target"
        >
          <span>Sensor Being Controlled (Process Variable)</span>
          <select
            value={config.targetChannelId}
            onChange={(e) => onChangeConfig({ targetChannelId: e.target.value })}
            className="bench-input"
          >
            {channels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.label} ({ch.unit})
              </option>
            ))}
          </select>
        </label>

        <div
          className="flex flex-col gap-1 text-[11px] text-slate-400"
          title="The goal value you want the sensor to stay locked onto"
        >
          <div className="flex items-center justify-between">
            <span>Target Value / Setpoint ({targetChannel?.unit ?? 'u'})</span>
            <input
              type="number"
              step="1"
              value={config.setpoint}
              onChange={(e) =>
                onChangeConfig({ setpoint: Number(e.target.value) || 0 })
              }
              className="bench-input w-20 py-0.5 text-right font-mono"
            />
          </div>
          <input
            type="range"
            min={targetChannel?.minHint ?? -100}
            max={targetChannel?.maxHint ?? 150}
            step="0.5"
            value={config.setpoint}
            onChange={(e) =>
              onChangeConfig({ setpoint: Number(e.target.value) })
            }
            className="w-full"
          />
        </div>
      </div>

      {/* PID Gains or Threshold Controls */}
      {config.mode === 'pid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <GainControl
            label="Kp · Reaction Speed"
            subtitle="Push strength toward target"
            tooltip="Proportional Gain (Kp): Higher values react faster, but too much causes wobbling and overshoot."
            value={config.kp}
            min={0}
            max={12}
            step={0.05}
            accent="text-cyan-300"
            onChange={(kp) => onChangeConfig({ kp })}
          />
          <GainControl
            label="Ki · Steady Drift Fix"
            subtitle="Clears leftover offset"
            tooltip="Integral Gain (Ki): Gradually eliminates small steady-state errors when the system sits slightly off target."
            value={config.ki}
            min={0}
            max={5}
            step={0.02}
            accent="text-amber-300"
            onChange={(ki) => onChangeConfig({ ki })}
          />
          <GainControl
            label="Kd · Smooth Braking"
            subtitle="Dampens overshoot"
            tooltip="Derivative Gain (Kd): Acts like shock absorbers—slows down fast swings to stop wobbling."
            value={config.kd}
            min={0}
            max={4}
            step={0.02}
            accent="text-violet-300"
            onChange={(kd) => onChangeConfig({ kd })}
          />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <label
            className="flex flex-col gap-1 text-[11px] text-slate-400"
            title="Actuator switches ON when the sensor drops below this value"
          >
            <span>Low Turn-On Threshold</span>
            <input
              type="number"
              step="1"
              value={config.thresholdLow}
              onChange={(e) =>
                onChangeConfig({ thresholdLow: Number(e.target.value) })
              }
              className="bench-input font-mono"
            />
          </label>
          <label
            className="flex flex-col gap-1 text-[11px] text-slate-400"
            title="Actuator switches OFF when the sensor rises above this value"
          >
            <span>High Turn-Off Threshold</span>
            <input
              type="number"
              step="1"
              value={config.thresholdHigh}
              onChange={(e) =>
                onChangeConfig({ thresholdHigh: Number(e.target.value) })
              }
              className="bench-input font-mono"
            />
          </label>
        </div>
      )}

      {/* Collapsible Advanced Loop Settings (Clamp, Anti-Windup, D-LPF) */}
      <div className="rounded-lg bg-bench-950/70 border border-bench-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvancedLoop((prev) => !prev)}
          className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] text-slate-400 hover:text-slate-200 transition"
        >
          <span>
            Advanced Loop Settings{' '}
            <span className="font-mono text-[10px] text-slate-500">
              (Clamp {config.outputMin}..{config.outputMax} ·{' '}
              {config.antiWindup ? 'Anti-Windup On' : 'Anti-Windup Off'})
            </span>
          </span>
          {showAdvancedLoop ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>

        {showAdvancedLoop && (
          <div className="border-t border-bench-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div
              className="flex items-center gap-2 font-mono text-slate-300"
              title="Limits the minimum and maximum actuator command (e.g., -100% to +100% motor PWM)"
            >
              <span className="text-slate-400 font-sans">Output Clamp:</span>
              <input
                type="number"
                value={config.outputMin}
                onChange={(e) =>
                  onChangeConfig({ outputMin: Number(e.target.value) })
                }
                className="bench-input w-16 py-0.5 text-center"
                aria-label="Output Min"
              />
              <span className="text-slate-500">to</span>
              <input
                type="number"
                value={config.outputMax}
                onChange={(e) =>
                  onChangeConfig({ outputMax: Number(e.target.value) })
                }
                className="bench-input w-16 py-0.5 text-center"
                aria-label="Output Max"
              />
            </div>

            <label
              className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer"
              title="Prevents the Integral (Ki) term from building up runaway overshoot while output is maxed out"
            >
              <input
                type="checkbox"
                checked={config.antiWindup}
                onChange={(e) =>
                  onChangeConfig({ antiWindup: e.target.checked })
                }
                className="rounded border-bench-600 bg-bench-900 accent-cyan-400"
              />
              Anti-Windup
            </label>

            {config.mode === 'pid' && (
              <div
                className="flex items-center gap-1.5 text-slate-300"
                title="Smooths noisy sensor spikes before computing Smooth Braking (Kd)"
              >
                <span className="text-slate-400">Brake Filter (D-LPF):</span>
                <input
                  type="range"
                  min={0.08}
                  max={1}
                  step={0.04}
                  value={config.derivativeFilterAlpha}
                  onChange={(e) =>
                    onChangeConfig({
                      derivativeFilterAlpha: Number(e.target.value),
                    })
                  }
                  className="w-20"
                />
                <span className="font-mono w-8 text-right">
                  {config.derivativeFilterAlpha.toFixed(2)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live P / I / D contribution + Output bar */}
      {latest && (
        <div className="grid grid-cols-4 gap-2 text-center font-mono text-[11px]">
          <TermBar label="P Term" value={latest.pTerm} maxAbs={maxTermAbs} color="bg-cyan-400" />
          <TermBar label="I Term" value={latest.iTerm} maxAbs={maxTermAbs} color="bg-amber-400" />
          <TermBar label="D Term" value={latest.dTerm} maxAbs={maxTermAbs} color="bg-violet-400" />
          <TermBar
            label={latest.saturated ? 'OUT (SAT)' : 'Actuator'}
            value={latest.output}
            maxAbs={Math.max(Math.abs(config.outputMax), Math.abs(config.outputMin), 1)}
            color={latest.saturated ? 'bg-rose-400' : 'bg-emerald-400'}
          />
        </div>
      )}

      {/* Stability Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
        <MetricTile
          label="Overshoot"
          tooltip="How far past the target value the system swings before turning back"
          value={`${metrics.overshootPercent.toFixed(1)}%`}
          warn={metrics.overshootPercent > 20}
        />
        <MetricTile
          label="Settling Time"
          tooltip="Seconds required for the signal to stay calmly within 5% of target"
          value={
            metrics.settlingTimeSec === null
              ? 'Unsettled'
              : `${metrics.settlingTimeSec.toFixed(2)}s`
          }
          warn={metrics.settlingTimeSec === null}
        />
        <MetricTile
          label="Steady Err"
          tooltip="Average leftover distance from the target value"
          value={metrics.steadyStateError.toFixed(2)}
          warn={Math.abs(metrics.steadyStateError) > 3.5}
        />
        <MetricTile
          label="Oscillation"
          tooltip="Wobble / ringing score from 0 (calm) to 100 (rapid back-and-forth swings)"
          value={`${metrics.oscillationIndex}/100`}
          warn={metrics.oscillationIndex >= 45}
        />
        <MetricTile
          label="Saturation"
          tooltip="Percent of time the actuator command is maxed out at its limit"
          value={`${metrics.saturationPercent.toFixed(0)}%`}
          warn={metrics.saturationPercent > 30}
        />
      </div>
    </div>
  );
};

interface GainControlProps {
  label: string;
  subtitle: string;
  tooltip: string;
  value: number;
  min: number;
  max: number;
  step: number;
  accent: string;
  onChange: (val: number) => void;
}

const GainControl: React.FC<GainControlProps> = ({
  label,
  subtitle,
  tooltip,
  value,
  min,
  max,
  step,
  accent,
  onChange,
}) => (
  <div
    title={tooltip}
    className="rounded-lg bg-bench-950/80 border border-bench-800 p-2.5 flex flex-col gap-1.5"
  >
    <div className="flex items-start justify-between gap-1 text-[11px]">
      <div className="min-w-0">
        <div className={`font-medium leading-tight ${accent}`}>{label}</div>
        <div className="text-[10px] text-slate-500 truncate">{subtitle}</div>
      </div>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
        className="bench-input w-16 py-0.5 text-right font-mono text-[11px] shrink-0"
      />
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={Math.min(value, max)}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full"
    />
  </div>
);

const TermBar: React.FC<{
  label: string;
  value: number;
  maxAbs: number;
  color: string;
}> = ({ label, value, maxAbs, color }) => {
  const pct = Math.min(100, (Math.abs(value) / maxAbs) * 100);
  return (
    <div className="rounded-md bg-bench-950/90 border border-bench-800 px-2 py-1.5">
      <div className="text-[10px] text-slate-400">{label}</div>
      <div className="text-slate-100 font-semibold mt-0.5">{value.toFixed(1)}</div>
      <div className="mt-1 h-1 w-full rounded-full bg-bench-800 overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

const MetricTile: React.FC<{
  label: string;
  tooltip: string;
  value: string;
  warn: boolean;
}> = ({ label, tooltip, value, warn }) => (
  <div
    title={tooltip}
    className="rounded-lg bg-bench-950/80 border border-bench-800 px-2.5 py-1.5"
  >
    <div className="text-[10px] text-slate-400">{label}</div>
    <div
      className={`font-mono text-xs font-semibold mt-0.5 ${
        warn ? 'text-amber-300' : 'text-slate-100'
      }`}
    >
      {value}
    </div>
  </div>
);
