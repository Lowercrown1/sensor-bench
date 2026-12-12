import React from 'react';
import { Flame, Waves, Sparkles, PlayCircle } from 'lucide-react';

export type QuickDemoScenarioId =
  | 'wobbly-line-robot'
  | 'glitchy-sonar'
  | 'custom-other-board';

interface QuickDemoBarProps {
  activeScenario: QuickDemoScenarioId | null;
  onSelectScenario: (scenario: QuickDemoScenarioId) => void;
}

const SCENARIOS: Array<{
  id: QuickDemoScenarioId;
  title: string;
  subtitle: string;
  badge: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClasses: string;
  activeClasses: string;
}> = [
  {
    id: 'wobbly-line-robot',
    title: 'Wobbly Line Robot',
    subtitle: 'Over-aggressive PID causing rapid overshoot & wobble',
    badge: 'PID Instability',
    icon: Flame,
    accentClasses: 'text-rose-300 bg-rose-500/15 border-rose-500/30',
    activeClasses: 'border-rose-400/70 bg-rose-500/10 ring-1 ring-rose-400/30',
  },
  {
    id: 'glitchy-sonar',
    title: 'Glitchy Sonar Sensor',
    subtitle: 'Periodic ultrasonic echo spikes & dropped frames',
    badge: 'Echo Dropouts',
    icon: Waves,
    accentClasses: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
    activeClasses: 'border-amber-400/70 bg-amber-500/10 ring-1 ring-amber-400/30',
  },
  {
    id: 'custom-other-board',
    title: "Custom Unknown Board ('Other')",
    subtitle: 'Feeds raw key:value stream for zero-setup auto-parsing',
    badge: 'Auto-Detect',
    icon: Sparkles,
    accentClasses: 'text-cyan-300 bg-cyan-500/15 border-cyan-500/30',
    activeClasses: 'border-cyan-400/70 bg-cyan-500/10 ring-1 ring-cyan-400/30',
  },
];

export const QuickDemoBar: React.FC<QuickDemoBarProps> = ({
  activeScenario,
  onSelectScenario,
}) => {
  return (
    <section
      aria-label="Try a Live Problem Guided Demo Scenarios"
      className="bench-panel p-3.5 bg-gradient-to-r from-bench-900/95 via-bench-900/95 to-violet-950/20"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2">
          <PlayCircle className="h-4 w-4 text-cyan-400" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Try a Live Problem
          </span>
          <span className="text-xs text-slate-400 hidden sm:inline">
            — One-click before/after scenarios for instant demoing
          </span>
        </div>
        {activeScenario && (
          <span className="text-[11px] font-mono text-cyan-300">
            Scenario active · Watch the live banner below &amp; click{' '}
            <strong className="text-white">Fix with AI</strong>
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {SCENARIOS.map((item) => {
          const Icon = item.icon;
          const isActive = activeScenario === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectScenario(item.id)}
              className={`group rounded-xl border p-3 text-left transition flex items-start gap-3 ${
                isActive
                  ? item.activeClasses
                  : 'bg-bench-950/85 border-bench-700/80 hover:border-bench-600 hover:bg-bench-900/90'
              }`}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${item.accentClasses}`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100 group-hover:text-white truncate">
                    {item.title}
                  </span>
                  <span className="shrink-0 rounded-full bg-bench-800 border border-bench-700 px-2 py-0.5 text-[10px] font-mono text-slate-300">
                    {item.badge}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                  {item.subtitle}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
