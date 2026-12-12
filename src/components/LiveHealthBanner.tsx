import React from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Sparkles,
  Loader2,
  PauseCircle,
} from 'lucide-react';
import type {
  ChannelDefinition,
  ChannelStats,
  ControlStabilityMetrics,
  StreamHealthStats,
} from '../types/telemetry';

interface LiveHealthBannerProps {
  isStreaming: boolean;
  channels: ChannelDefinition[];
  channelStats: Record<string, ChannelStats>;
  streamHealth: StreamHealthStats;
  stabilityMetrics: ControlStabilityMetrics;
  targetChannelId: string;
  universalFallbackActive: boolean;
  diagnosing: boolean;
  onFixWithAI: () => void;
}

type BannerSeverity = 'healthy' | 'warning' | 'critical' | 'standby';

export const LiveHealthBanner: React.FC<LiveHealthBannerProps> = ({
  isStreaming,
  channels,
  channelStats,
  streamHealth,
  stabilityMetrics,
  targetChannelId,
  universalFallbackActive,
  diagnosing,
  onFixWithAI,
}) => {
  const targetChannel = channels.find((c) => c.id === targetChannelId);
  const targetStats = targetChannel ? channelStats[targetChannel.id] : undefined;

  const { severity, pillLabel, sentence } = derivePlainEnglishHealth({
    isStreaming,
    channelCount: channels.length,
    targetChannelLabel: targetChannel?.label ?? 'sensor',
    targetStats,
    streamHealth,
    stabilityMetrics,
    universalFallbackActive,
  });

  const styles: Record<
    BannerSeverity,
    {
      container: string;
      pill: string;
      icon: React.ComponentType<{ className?: string }>;
    }
  > = {
    healthy: {
      container:
        'border-emerald-500/35 bg-gradient-to-r from-emerald-950/35 via-bench-900/95 to-bench-900/95',
      pill: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
      icon: CheckCircle2,
    },
    warning: {
      container:
        'border-amber-500/40 bg-gradient-to-r from-amber-950/35 via-bench-900/95 to-bench-900/95',
      pill: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
      icon: AlertTriangle,
    },
    critical: {
      container:
        'border-rose-500/45 bg-gradient-to-r from-rose-950/40 via-bench-900/95 to-bench-900/95',
      pill: 'bg-rose-500/20 text-rose-200 border-rose-400/50',
      icon: AlertCircle,
    },
    standby: {
      container: 'border-bench-700/80 bg-bench-900/95',
      pill: 'bg-slate-700/40 text-slate-300 border-slate-600/60',
      icon: PauseCircle,
    },
  };

  const activeStyle = styles[severity];
  const StatusIcon = activeStyle.icon;

  return (
    <section
      aria-label="What's Happening Right Now"
      className={`rounded-xl border px-4 py-3 shadow-lg shadow-black/25 flex flex-wrap items-center justify-between gap-3 ${activeStyle.container}`}
    >
      <div className="flex flex-wrap items-center gap-3 min-w-0 flex-1">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold shrink-0 ${activeStyle.pill}`}
        >
          <StatusIcon className="h-3.5 w-3.5" />
          {pillLabel}
        </span>

        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            What&apos;s Happening Right Now
          </div>
          <p className="text-sm font-medium text-slate-100 leading-snug">
            {sentence}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onFixWithAI}
        disabled={diagnosing}
        className="bench-btn bg-gradient-to-r from-violet-500 to-cyan-500 hover:from-violet-400 hover:to-cyan-400 text-slate-950 font-semibold px-3.5 py-2 shadow-md shadow-violet-500/20 shrink-0"
      >
        {diagnosing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Diagnosing...
          </>
        ) : (
          <>
            <Sparkles className="h-4 w-4" />
            Fix with AI
          </>
        )}
      </button>
    </section>
  );
};

function derivePlainEnglishHealth(params: {
  isStreaming: boolean;
  channelCount: number;
  targetChannelLabel: string;
  targetStats?: ChannelStats;
  streamHealth: StreamHealthStats;
  stabilityMetrics: ControlStabilityMetrics;
  universalFallbackActive: boolean;
}): { severity: BannerSeverity; pillLabel: string; sentence: string } {
  const {
    isStreaming,
    channelCount,
    targetChannelLabel,
    targetStats,
    streamHealth,
    stabilityMetrics,
    universalFallbackActive,
  } = params;

  if (!isStreaming && streamHealth.totalFrames === 0) {
    return {
      severity: 'standby',
      pillLabel: 'Standby',
      sentence:
        'Pick a live demo scenario above, start the simulator, or connect a microcontroller over Web Serial to inspect real-time behavior.',
    };
  }

  if (stabilityMetrics.stabilityStatus === 'oscillating') {
    return {
      severity: 'critical',
      pillLabel: 'Warning · Oscillating',
      sentence: `High oscillation detected (${stabilityMetrics.oscillationIndex}/100) — system is overshooting target (${stabilityMetrics.overshootPercent.toFixed(0)}%) and wobbling back and forth.`,
    };
  }

  if (stabilityMetrics.stabilityStatus === 'saturated') {
    return {
      severity: 'critical',
      pillLabel: 'Critical · Saturated',
      sentence: `Actuator output is pinned at its limit ${stabilityMetrics.saturationPercent.toFixed(0)}% of the time — controller gains may be too aggressive or overloaded.`,
    };
  }

  if (streamHealth.dropoutPercent >= 5) {
    return {
      severity: 'warning',
      pillLabel: 'Warning · Dropouts',
      sentence: `Signal dropouts detected (${streamHealth.dropoutPercent.toFixed(1)}% missing packets) — check sensor wiring, echo interference, or serial baud rate.`,
    };
  }

  const highNoise =
    targetStats &&
    targetStats.sampleCount > 6 &&
    targetStats.jitter >
      Math.max(3.5, Math.abs(targetStats.max - targetStats.min) * 0.14);

  if (highNoise) {
    return {
      severity: 'warning',
      pillLabel: 'Warning · Noisy Signal',
      sentence: `Elevated spikes and jitter detected on ${targetChannelLabel} (jitter ${targetStats.jitter.toFixed(1)}) — sensor readings are jumping erratically.`,
    };
  }

  if (stabilityMetrics.stabilityStatus === 'underdamped') {
    return {
      severity: 'warning',
      pillLabel: 'Caution · Overshooting',
      sentence: `Control loop is slightly overshooting or still settling — increasing Smooth Braking (Kd) or lowering Reaction Speed (Kp) can steady it.`,
    };
  }

  if (universalFallbackActive) {
    return {
      severity: 'healthy',
      pillLabel: 'Auto-Detected',
      sentence: `Universal parser automatically discovered ${channelCount} live channels (${streamHealth.lastDetectedFormat}) and auto-scaled the plot with zero manual setup.`,
    };
  }

  return {
    severity: 'healthy',
    pillLabel: 'Healthy',
    sentence: `Signal stream (${streamHealth.sampleRateHz.toFixed(1)} Hz) and control loop are stable and tracking smoothly.`,
  };
}
