import React, { useState } from 'react';
import {
  Cloud,
  HardDrive,
  Save,
  Trash2,
  FolderOpen,
  Download,
  LogIn,
  LogOut,
  UserCheck,
} from 'lucide-react';
import type { SavedBenchRun } from '../types/telemetry';
import type { BenchUser, FirebaseStatus } from '../services/firebaseService';

interface RunsVaultPanelProps {
  firebaseStatus: FirebaseStatus;
  user: BenchUser | null;
  runs: SavedBenchRun[];
  saving: boolean;
  authError: string | null;
  onSignInGoogle: () => void;
  onSignInGuest: () => void;
  onSignOut: () => void;
  onSaveRun: (runName: string) => void;
  onLoadRun: (run: SavedBenchRun) => void;
  onDeleteRun: (runId: string) => void;
  onExportCsv: () => void;
  onExportJson: () => void;
}

export const RunsVaultPanel: React.FC<RunsVaultPanelProps> = ({
  firebaseStatus,
  user,
  runs,
  saving,
  authError,
  onSignInGoogle,
  onSignInGuest,
  onSignOut,
  onSaveRun,
  onLoadRun,
  onDeleteRun,
  onExportCsv,
  onExportJson,
}) => {
  const [runName, setRunName] = useState('');

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const label =
      runName.trim() ||
      `Run ${new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })}`;
    onSaveRun(label);
    setRunName('');
  };

  return (
    <div className="bench-panel p-4 flex flex-col gap-3">
      {/* Header & Auth Status */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
              firebaseStatus.configured
                ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                : 'bg-slate-700/30 border-bench-600 text-slate-300'
            }`}
          >
            {firebaseStatus.configured ? (
              <Cloud className="h-4 w-4" />
            ) : (
              <HardDrive className="h-4 w-4" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">
                Runs & Presets Vault
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-mono border ${
                  firebaseStatus.configured
                    ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                    : 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                }`}
              >
                {firebaseStatus.configured
                  ? `Firebase (${firebaseStatus.projectId})`
                  : 'Local Fallback (Offline Ready)'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {firebaseStatus.configured
                ? 'Synced with Firebase Auth + Firestore with local offline mirror.'
                : 'No Firebase env vars set — safely saving runs & PID presets in localStorage.'}
            </p>
          </div>
        </div>

        {/* Auth controls when Firebase is configured */}
        {firebaseStatus.configured && (
          <div className="flex items-center gap-1.5">
            {user && user.provider === 'firebase' ? (
              <>
                <span className="inline-flex items-center gap-1 rounded-md bg-bench-950 border border-bench-700 px-2 py-1 text-[11px] text-slate-300">
                  <UserCheck className="h-3 w-3 text-emerald-400" />
                  {user.displayName}
                </span>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="bench-btn-secondary px-2"
                  title="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onSignInGoogle}
                  className="bench-btn-secondary text-sky-300 border-sky-500/35"
                >
                  <LogIn className="h-3.5 w-3.5" /> Sign In (Google)
                </button>
                <button
                  type="button"
                  onClick={onSignInGuest}
                  className="bench-btn-secondary"
                >
                  Guest Sync
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {authError && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-2.5 py-1.5 text-[11px] text-rose-200">
          {authError}
        </div>
      )}

      {/* Save Snapshot Form + Export Actions */}
      <form onSubmit={handleSave} className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={runName}
          onChange={(e) => setRunName(e.target.value)}
          placeholder="Name this run or PID preset (e.g. Line Bot Tuned v2)..."
          className="bench-input flex-1 min-w-[200px]"
        />
        <button
          type="submit"
          disabled={saving}
          className="bench-btn-primary"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving...' : 'Save Snapshot'}
        </button>
        <button
          type="button"
          onClick={onExportCsv}
          className="bench-btn-secondary"
          title="Export buffered telemetry frames as CSV"
        >
          <Download className="h-3.5 w-3.5" /> CSV
        </button>
        <button
          type="button"
          onClick={onExportJson}
          className="bench-btn-secondary"
          title="Export full bench session JSON"
        >
          <Download className="h-3.5 w-3.5" /> JSON
        </button>
      </form>

      {/* Saved Runs List */}
      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
        {runs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-bench-700 bg-bench-950/60 px-3 py-4 text-center text-xs text-slate-500">
            No saved runs yet. Save a snapshot to bookmark your board config, PID
            gains, telemetry buffer, and Gemini diagnosis.
          </div>
        ) : (
          runs.map((run) => (
            <div
              key={run.id}
              className="rounded-lg border border-bench-800 bg-bench-950/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2 hover:border-bench-600 transition"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-100 truncate">
                    {run.name}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-mono uppercase ${
                      run.storageBackend === 'firebase'
                        ? 'bg-sky-500/15 text-sky-300'
                        : 'bg-bench-800 text-slate-400'
                    }`}
                  >
                    {run.storageBackend}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5 flex flex-wrap gap-2">
                  <span>{run.boardProfileId}</span>
                  <span>
                    PID({run.controlConfig.kp}/{run.controlConfig.ki}/
                    {run.controlConfig.kd})
                  </span>
                  <span>{run.channels.length} ch</span>
                  <span>
                    {new Date(run.createdAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onLoadRun(run)}
                  className="bench-btn-secondary text-cyan-300 border-cyan-500/30"
                >
                  <FolderOpen className="h-3.5 w-3.5" /> Load
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteRun(run.id)}
                  className="bench-btn-secondary px-2 text-rose-300 hover:bg-rose-500/15"
                  title="Delete saved run"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
