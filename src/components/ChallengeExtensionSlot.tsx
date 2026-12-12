import React, { useState } from 'react';
import { Puzzle, ChevronDown, ChevronUp, Sparkles, Terminal } from 'lucide-react';
import type { ChallengeExtensionContext } from '../types/telemetry';

interface ChallengeExtensionSlotProps {
  context: ChallengeExtensionContext;
}

/**
 * Isolated extension slot reserved for event-day BuilderSpace Challenge features.
 * Drop in custom scoring logic, hardware challenge validators, or actuator macros here
 * using `context` without touching core engine or service boundaries.
 */
export const ChallengeExtensionSlot: React.FC<ChallengeExtensionSlotProps> = ({
  context,
}) => {
  const [expanded, setExpanded] = useState(false);

  const activeChannelCount = context.channels.filter((c) => c.visible).length;

  return (
    <section
      aria-label="BuilderSpace Challenge Extension Slot"
      className="bench-panel border-dashed border-cyan-500/35 bg-gradient-to-r from-bench-900/95 via-bench-900/95 to-cyan-950/20 overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
            <Puzzle className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">
                Challenge Extension Slot
              </h2>
              <span className="rounded-full bg-cyan-500/15 border border-cyan-400/30 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-cyan-300">
                Event-Day Ready
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Isolated mount point in{' '}
              <code className="font-mono text-cyan-300/90">
                src/components/ChallengeExtensionSlot.tsx
              </code>{' '}
              wired to live telemetry, PID control, and Gemini diagnostics.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-md bg-bench-950/90 border border-bench-700 px-2.5 py-1 text-[11px] font-mono text-slate-300">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                context.isStreaming ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
              }`}
            />
            {activeChannelCount} ch · {context.streamHealth.sampleRateHz.toFixed(1)} Hz ·{' '}
            {context.stabilityMetrics.stabilityStatus.toUpperCase()}
          </span>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="bench-btn-secondary"
          >
            {expanded ? (
              <>
                Hide Contract <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Inspect Context <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-bench-700/70 bg-bench-950/60 px-4 py-3 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-bench-700/70 bg-bench-900/80 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 font-medium text-cyan-300">
              <Terminal className="h-3.5 w-3.5" /> Live Stream Context
            </div>
            <div className="font-mono text-[11px] text-slate-300 space-y-0.5">
              <div>board: {context.boardProfile.shortLabel}</div>
              <div>source: {context.sourceMode}</div>
              <div>framesBuffered: {context.frames.length}</div>
              <div>parser: {context.streamHealth.parserMode}</div>
            </div>
          </div>

          <div className="rounded-lg border border-bench-700/70 bg-bench-900/80 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 font-medium text-amber-300">
              <Sparkles className="h-3.5 w-3.5" /> Control & AI Hooks
            </div>
            <div className="font-mono text-[11px] text-slate-300 space-y-0.5">
              <div>mode: {context.controlConfig.mode.toUpperCase()}</div>
              <div>
                output:{' '}
                {context.latestControlSample
                  ? context.latestControlSample.output.toFixed(2)
                  : '—'}
              </div>
              <div>
                diagnosis: {context.latestDiagnosis?.overallHealth ?? 'none'}
              </div>
              <div>actions: injectControlPatch(), injectRawLine()</div>
            </div>
          </div>

          <div className="rounded-lg border border-bench-700/70 bg-bench-900/80 p-3 flex flex-col justify-between gap-2">
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Test the isolated slot hooks right now by injecting a custom multi-sensor
              line into the universal parser pipeline.
            </p>
            <button
              type="button"
              onClick={() =>
                context.injectRawLine(
                  `ext_probe:${(25 + Math.random() * 15).toFixed(2)} temp_c:${(
                    31 +
                    Math.random() * 2.5
                  ).toFixed(1)}`
                )
              }
              className="bench-btn-secondary w-full justify-center text-cyan-300 border-cyan-500/30 hover:border-cyan-400/60"
            >
              Inject Sample Extension Telemetry
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
