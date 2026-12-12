import React, { useRef, useState } from 'react';
import {
  Sparkles,
  Upload,
  X,
  KeyRound,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Wrench,
  Cpu,
  Sliders,
  Loader2,
} from 'lucide-react';
import type {
  GeminiDiagnosticReport,
  SuggestedPidPatch,
} from '../types/telemetry';
import {
  resolveGeminiApiKey,
  type DiagnosticPhotoAttachment,
} from '../services/geminiService';

interface GeminiDiagnosticsPanelProps {
  report: GeminiDiagnosticReport | null;
  loading: boolean;
  error: string | null;
  apiKeyOverride: string;
  userSymptomNote: string;
  photo: DiagnosticPhotoAttachment | null;
  onApiKeyOverrideChange: (key: string) => void;
  onSymptomNoteChange: (note: string) => void;
  onPhotoChange: (photo: DiagnosticPhotoAttachment | null) => void;
  onRunGemini: () => void;
  onRunLocalFallback: () => void;
  onApplySuggestedPid: (patch: SuggestedPidPatch) => void;
}

export const GeminiDiagnosticsPanel: React.FC<GeminiDiagnosticsPanelProps> = ({
  report,
  loading,
  error,
  apiKeyOverride,
  userSymptomNote,
  photo,
  onApiKeyOverrideChange,
  onSymptomNoteChange,
  onPhotoChange,
  onRunGemini,
  onRunLocalFallback,
  onApplySuggestedPid,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showKeyInput, setShowKeyInput] = useState(false);

  const hasApiKey = Boolean(resolveGeminiApiKey(apiKeyOverride));

  const handleFileSelected = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return;
      const base64Data = dataUrl.slice(commaIdx + 1);
      onPhotoChange({
        name: file.name,
        mimeType: file.type || 'image/jpeg',
        base64Data,
        previewUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const healthMeta = {
    healthy: {
      badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
      icon: CheckCircle2,
      label: 'Healthy',
    },
    warning: {
      badge: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
      icon: AlertTriangle,
      label: 'Warning',
    },
    critical: {
      badge: 'bg-rose-500/15 text-rose-300 border-rose-400/40',
      icon: AlertCircle,
      label: 'Critical',
    },
  };

  return (
    <div className="bench-panel p-4 flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/15 border border-violet-400/35 text-violet-300">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">
                AI Root-Cause Diagnostics
              </h2>
              <span className="rounded-full bg-violet-500/15 border border-violet-400/35 px-2 py-0.5 text-[10px] font-mono text-violet-200">
                gemini-3.5-flash-lite
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Structured JSON diagnostics using board profile, telemetry stats, PID
              stability & optional wiring photo.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowKeyInput((prev) => !prev)}
          className={`bench-btn text-[11px] border ${
            hasApiKey
              ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
              : 'bg-amber-500/15 text-amber-300 border-amber-400/40'
          }`}
          title="Configure session Gemini API key"
        >
          <KeyRound className="h-3.5 w-3.5" />
          {hasApiKey ? 'API Key Ready' : 'Set API Key'}
        </button>
      </div>

      {/* Optional session API key drawer */}
      {showKeyInput && (
        <div className="rounded-lg bg-bench-950/90 border border-bench-700 p-2.5 flex flex-col gap-1.5 text-[11px]">
          <div className="flex items-center justify-between text-slate-300">
            <span>Session Gemini API Key (overrides VITE_GEMINI_API_KEY)</span>
            {apiKeyOverride && (
              <button
                type="button"
                onClick={() => onApiKeyOverrideChange('')}
                className="text-rose-300 hover:underline"
              >
                Clear
              </button>
            )}
          </div>
          <input
            type="password"
            value={apiKeyOverride}
            onChange={(e) => onApiKeyOverrideChange(e.target.value)}
            placeholder="AIzaSy... (stored only in memory for this browser session)"
            className="bench-input font-mono text-xs"
          />
        </div>
      )}

      {/* Symptom note + Optional Wiring Photo Upload */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <div className="sm:col-span-7 flex flex-col gap-1">
          <label className="text-[11px] text-slate-400">
            Observed Symptom / Bench Context (optional)
          </label>
          <textarea
            rows={2}
            value={userSymptomNote}
            onChange={(e) => onSymptomNoteChange(e.target.value)}
            placeholder="e.g., Robot oscillates on sharp curves, or HC-SR04 spikes when motor PWM > 70%..."
            className="bench-input resize-none text-xs"
          />
        </div>

        <div className="sm:col-span-5 flex flex-col gap-1">
          <label className="text-[11px] text-slate-400">
            Wiring / Setup Photo (optional)
          </label>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => handleFileSelected(e.target.files?.[0])}
          />
          {photo ? (
            <div className="relative h-[54px] rounded-lg border border-violet-400/40 bg-bench-950 overflow-hidden flex items-center gap-2 px-2">
              <img
                src={photo.previewUrl}
                alt="Uploaded wiring setup"
                className="h-10 w-10 rounded object-cover border border-bench-700 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-200 truncate">
                  {photo.name}
                </div>
                <div className="text-[10px] font-mono text-violet-300">
                  Attached for multimodal vision
                </div>
              </div>
              <button
                type="button"
                onClick={() => onPhotoChange(null)}
                className="text-slate-400 hover:text-rose-300 p-1"
                title="Remove photo"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-[54px] rounded-lg border border-dashed border-bench-600 hover:border-violet-400/60 bg-bench-950/70 flex items-center justify-center gap-2 text-xs text-slate-400 hover:text-violet-200 transition"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Breadboard / Wiring Photo
            </button>
          )}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onRunGemini}
          disabled={loading}
          className="bench-btn bg-gradient-to-r from-violet-500 to-cyan-500 hover:from-violet-400 hover:to-cyan-400 text-slate-950 font-semibold py-2 px-4 shadow-md shadow-violet-500/20"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Analyzing Telemetry with Gemini...
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              Diagnose with Gemini
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onRunLocalFallback}
          disabled={loading}
          className="bench-btn-secondary py-2"
          title="Run instant offline rule-based telemetry check without API call"
        >
          Run Offline Heuristic Check
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-3 py-2 text-xs text-rose-200 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
          <div className="space-y-1">
            <div>{error}</div>
            {!hasApiKey && (
              <div className="text-[11px] text-rose-200/80">
                Tip: Click <strong>Set API Key</strong> above or use{' '}
                <strong>Run Offline Heuristic Check</strong> for an instant offline demo.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Structured Diagnostic Report Output */}
      {report && (
        <div className="flex flex-col gap-3 pt-1 border-t border-bench-700/70">
          {/* Summary Banner */}
          <div className="rounded-lg bg-bench-950/90 border border-bench-700/80 p-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {(() => {
                  const meta = healthMeta[report.overallHealth];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badge}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {meta.label}
                    </span>
                  );
                })()}
                <span className="text-[11px] font-mono text-slate-400">
                  {report.source === 'gemini'
                    ? `Gemini Structured JSON (${report.model})`
                    : report.model}
                </span>
              </div>
              <span className="text-[10px] font-mono text-slate-500">
                {new Date(report.generatedAt).toLocaleTimeString()}
              </span>
            </div>

            <p className="text-xs text-slate-200 leading-relaxed">
              {report.summary}
            </p>

            {report.boardSpecificNotes && (
              <div className="rounded-md bg-bench-900/90 border border-bench-700/70 px-2.5 py-2 text-[11px] text-cyan-200/90 flex items-start gap-2">
                <Cpu className="h-3.5 w-3.5 shrink-0 mt-0.5 text-cyan-400" />
                <span>{report.boardSpecificNotes}</span>
              </div>
            )}
          </div>

          {/* Suggested PID Patch */}
          {report.suggestedPid &&
            (report.suggestedPid.kp !== undefined ||
              report.suggestedPid.ki !== undefined ||
              report.suggestedPid.kd !== undefined) && (
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/35 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
                    <Sliders className="h-3.5 w-3.5" />
                    Suggested PID Tuning Patch
                  </div>
                  <div className="font-mono text-xs text-emerald-100 flex flex-wrap gap-3">
                    {report.suggestedPid.kp !== undefined && (
                      <span>Kp: {report.suggestedPid.kp}</span>
                    )}
                    {report.suggestedPid.ki !== undefined && (
                      <span>Ki: {report.suggestedPid.ki}</span>
                    )}
                    {report.suggestedPid.kd !== undefined && (
                      <span>Kd: {report.suggestedPid.kd}</span>
                    )}
                  </div>
                  <p className="text-[11px] text-emerald-200/80">
                    {report.suggestedPid.rationale}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onApplySuggestedPid(report.suggestedPid!)}
                  className="bench-btn bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-semibold shrink-0"
                >
                  Apply PID Gains
                </button>
              </div>
            )}

          {/* Root Causes */}
          {report.rootCauses.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Ranked Root Causes
              </h3>
              <div className="space-y-2">
                {report.rootCauses.map((cause, idx) => (
                  <div
                    key={`${cause.title}-${idx}`}
                    className="rounded-lg bg-bench-950/85 border border-bench-800 p-2.5 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-100">
                          {cause.title}
                        </span>
                        <span className="rounded bg-bench-800 border border-bench-700 px-1.5 py-0.5 text-[10px] font-mono uppercase text-cyan-300">
                          {cause.category}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-violet-300 font-semibold">
                        {Math.round(cause.confidence)}% conf
                      </span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-bench-800 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-violet-400 to-cyan-400"
                        style={{
                          width: `${Math.min(100, Math.max(5, cause.confidence))}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      {cause.evidence}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Steps */}
          {report.actionSteps.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Recommended Wiring & Tuning Steps
              </h3>
              <div className="space-y-1.5">
                {report.actionSteps.map((step, idx) => (
                  <div
                    key={`${step.title}-${idx}`}
                    className="rounded-lg bg-bench-950/80 border border-bench-800 px-3 py-2 flex items-start gap-2.5"
                  >
                    <Wrench className="h-3.5 w-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-100">
                          {step.title}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-mono uppercase ${
                            step.priority === 'high'
                              ? 'bg-rose-500/20 text-rose-300'
                              : step.priority === 'medium'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-slate-700/50 text-slate-300'
                          }`}
                        >
                          {step.priority}
                        </span>
                        <span className="rounded bg-bench-800 px-1.5 py-0.5 text-[9px] font-mono uppercase text-slate-400">
                          {step.type}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                        {step.details}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
