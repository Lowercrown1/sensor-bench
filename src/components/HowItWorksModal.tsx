import React, { useEffect } from 'react';
import {
  X,
  Cpu,
  Sliders,
  Sparkles,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react';

interface HowItWorksModalProps {
  open: boolean;
  onClose: () => void;
  onStartDemo: () => void;
}

const STEPS = [
  {
    step: '01',
    title: 'Connect Any Board or Simulator',
    description:
      'Plug in an Arduino Nano (5V), ESP32 (3.3V), or any unknown custom board via Web Serial. Unrecognized formats automatically trigger the Universal Parser—or run built-in sensor physics presets with zero hardware.',
    highlight: 'Zero dead-end parser errors · Auto-creates channels',
    icon: Cpu,
    accent: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/35',
  },
  {
    step: '02',
    title: 'Watch & Tune Control Behavior',
    description:
      'Spot signal noise, dropouts, and wobbling right on the live oscilloscope. Slide Reaction Speed (Kp), Steady Drift Fix (Ki), and Smooth Braking (Kd) to see overshoot and settling time improve in real time.',
    highlight: 'Closed-loop feedback · Live stability metrics',
    icon: Sliders,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    step: '03',
    title: 'Diagnose & Fix with Gemini',
    description:
      'Hit "Fix with AI" (and optionally upload a breadboard/wiring photo). Gemini 2.5 Flash inspects your board profile, live telemetry, and PID response to return ranked root causes, wiring checks, and 1-click PID patches.',
    highlight: 'Structured JSON output · Save runs to Firebase or Local',
    icon: Sparkles,
    accent: 'text-violet-300 bg-violet-500/15 border-violet-400/35',
  },
];

export const HowItWorksModal: React.FC<HowItWorksModalProps> = ({
  open,
  onClose,
  onStartDemo,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-it-works-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl border border-bench-600 bg-bench-900 shadow-2xl shadow-black/60 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-bench-700/80 px-6 py-4 bg-gradient-to-r from-bench-900 via-bench-900 to-cyan-950/30">
          <div>
            <span className="inline-flex items-center rounded-full bg-cyan-500/15 border border-cyan-400/35 px-2.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-cyan-300">
              Judge &amp; Quick-Start Guide
            </span>
            <h2
              id="how-it-works-title"
              className="text-lg font-bold text-white mt-1.5"
            >
              How SensorBench Studio Works in 3 Steps
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Turn messy hardware sensor streams into tuned control loops and AI-verified
              root-cause fixes in under a minute.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:text-white hover:bg-bench-800 transition"
            aria-label="Close guide"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 3-Step Visual Walkthrough */}
        <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-4">
          {STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="rounded-xl border border-bench-700/80 bg-bench-950/85 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-lg border ${item.accent}`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="font-mono text-xs font-bold text-slate-500">
                      STEP {item.step}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-white">
                    {item.title}
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {item.description}
                  </p>
                </div>

                <div className="pt-2 border-t border-bench-800 flex items-center gap-1.5 text-[11px] text-slate-300">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>{item.highlight}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer CTA */}
        <div className="border-t border-bench-700/80 bg-bench-950/70 px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-400">
            Tip: Try <strong className="text-slate-200">&ldquo;Wobbly Line Robot&rdquo;</strong>{' '}
            first, then click <strong className="text-cyan-300">Fix with AI</strong> to see the
            before/after workflow.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="bench-btn-secondary"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onStartDemo();
              }}
              className="bench-btn-primary"
            >
              Launch Wobbly Robot Demo <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
