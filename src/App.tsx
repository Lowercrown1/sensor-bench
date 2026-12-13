import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Cpu, Github, HelpCircle, Radio, Sparkles } from 'lucide-react';
import {
  BOARD_PROFILES,
  createChannelsFromPresets,
  type BoardProfileId,
  type ChallengeExtensionContext,
  type ChannelDefinition,
  type ControlLoopConfig,
  type ControlLoopSample,
  type GeminiDiagnosticReport,
  type SavedBenchRun,
  type SerialRawLogEntry,
  type SimulatorConfig,
  type SimulatorPresetId,
  type SuggestedPidPatch,
  type TelemetryFrame,
} from './types/telemetry';
import {
  MultiSensorSimulator,
  SIMULATOR_PRESETS,
  WebSerialManager,
  computeChannelStats,
  computeStreamHealth,
  mergeDiscoveredChannels,
  parseSerialLine,
} from './engine/serialAndSimEngine';
import {
  ControlLoopEngine,
  getDefaultControlConfig,
} from './engine/controlLoop';
import {
  diagnoseWithGemini,
  runLocalHeuristicDiagnosis,
  type DiagnosticPhotoAttachment,
} from './services/geminiService';
import {
  deleteBenchRun,
  getFirebaseStatus,
  loadBenchRuns,
  saveBenchRun,
  signInAnonymouslyBench,
  signInWithGoogleBench,
  signOutBench,
  subscribeToAuth,
  type BenchUser,
} from './services/firebaseService';
import { BoardAndSourceBar } from './components/BoardAndSourceBar';
import { TelemetryChart } from './components/TelemetryChart';
import { ControlLoopPanel } from './components/ControlLoopPanel';
import { GeminiDiagnosticsPanel } from './components/GeminiDiagnosticsPanel';
import { RunsVaultPanel } from './components/RunsVaultPanel';
import { ChallengeExtensionSlot } from './components/ChallengeExtensionSlot';
import {
  QuickDemoBar,
  type QuickDemoScenarioId,
} from './components/QuickDemoBar';
import { LiveHealthBanner } from './components/LiveHealthBanner';
import { HowItWorksModal } from './components/HowItWorksModal';

const MAX_BUFFER_FRAMES = 400;
const MAX_RAW_LOGS = 60;

export function App() {
  // Board profile & overrides
  const [boardProfileId, setBoardProfileId] =
    useState<BoardProfileId>('esp32');
  const boardProfile = BOARD_PROFILES[boardProfileId];
  const [boardNotes, setBoardNotes] = useState<string>('');
  const [baudRate, setBaudRate] = useState<number>(
    BOARD_PROFILES.esp32.defaultBaudRate
  );
  const [voltageRef, setVoltageRef] = useState<number>(
    BOARD_PROFILES.esp32.voltageRef
  );
  const [universalFallbackActive, setUniversalFallbackActive] =
    useState<boolean>(false);

  // Telemetry source state
  const [sourceMode, setSourceMode] = useState<'simulator' | 'serial'>(
    'simulator'
  );
  const [simRunning, setSimRunning] = useState<boolean>(true);
  const [simConfig, setSimConfig] = useState<SimulatorConfig>({
    preset: 'line-array',
    sampleRateHz: 25,
    noiseLevel: 0.22,
    dropoutRate: 0.01,
    glitchRate: 0.02,
    disturbanceActive: false,
    closedLoopFeedback: true,
  });

  // Web Serial state
  const [serialConnected, setSerialConnected] = useState<boolean>(false);
  const [serialPortLabel, setSerialPortLabel] =
    useState<string>('Disconnected');
  const [serialError, setSerialError] = useState<string | null>(null);
  const [showRawLog, setShowRawLog] = useState<boolean>(false);
  const [rawLogs, setRawLogs] = useState<SerialRawLogEntry[]>([]);

  // Channels & telemetry buffer
  const [channels, setChannels] = useState<ChannelDefinition[]>(
    () => SIMULATOR_PRESETS['line-array'].channels
  );
  const [frames, setFrames] = useState<TelemetryFrame[]>([]);
  const [autoScale, setAutoScale] = useState<boolean>(true);
  const [totalFrames, setTotalFrames] = useState<number>(0);
  const [droppedFrames, setDroppedFrames] = useState<number>(0);
  const [lastDetectedFormat, setLastDetectedFormat] =
    useState<string>('simulator');

  // Control loop / PID state
  const [controlConfig, setControlConfig] = useState<ControlLoopConfig>(() =>
    getDefaultControlConfig('line-array', 'line_err')
  );
  const [controlHistory, setControlHistory] = useState<ControlLoopSample[]>([]);

  // Gemini Diagnostics state
  const [diagnosticReport, setDiagnosticReport] =
    useState<GeminiDiagnosticReport | null>(null);
  const [diagnosing, setDiagnosing] = useState<boolean>(false);
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null);
  const [apiKeyOverride, setApiKeyOverride] = useState<string>('');
  const [userSymptomNote, setUserSymptomNote] = useState<string>('');
  const [photoAttachment, setPhotoAttachment] =
    useState<DiagnosticPhotoAttachment | null>(null);

  // Firebase / Local Vault state
  const firebaseStatus = useMemo(() => getFirebaseStatus(), []);
  const [user, setUser] = useState<BenchUser | null>(null);
  const [savedRuns, setSavedRuns] = useState<SavedBenchRun[]>([]);
  const [savingRun, setSavingRun] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Guided UX & Hardware-in-the-Loop (HIL) state
  const [activeScenario, setActiveScenario] =
    useState<QuickDemoScenarioId | null>(null);
  const [customDemoRunning, setCustomDemoRunning] = useState<boolean>(false);
  const [showHowItWorks, setShowHowItWorks] = useState<boolean>(false);
  const [hilPlantEnabled, setHilPlantEnabled] = useState<boolean>(false);

  const hilPlantActive = serialConnected && hilPlantEnabled;

  // Mutable engine instances & refs for glitch-free streaming loops
  const simulatorRef = useRef<MultiSensorSimulator>(new MultiSensorSimulator());
  const serialManagerRef = useRef<WebSerialManager>(new WebSerialManager());
  const controlEngineRef = useRef<ControlLoopEngine>(new ControlLoopEngine(240));
  const lastControlOutputRef = useRef<number>(0);
  const serialSeqRef = useRef<number>(0);
  const rawLogIdRef = useRef<number>(0);
  const customDemoTimerRef = useRef<number | null>(null);
  const customDemoTickRef = useRef<number>(0);
  const customDemoErrRef = useRef<number>(-9);
  const customDemoVelRef = useRef<number>(0);

  const boardProfileRef = useRef(boardProfile);
  const channelsRef = useRef(channels);
  const controlConfigRef = useRef(controlConfig);
  const simConfigRef = useRef(simConfig);
  const hilPlantActiveRef = useRef(hilPlantActive);

  useEffect(() => {
    hilPlantActiveRef.current = hilPlantActive;
  }, [hilPlantActive]);

  useEffect(() => {
    boardProfileRef.current = boardProfile;
  }, [boardProfile]);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  useEffect(() => {
    controlConfigRef.current = controlConfig;
  }, [controlConfig]);

  useEffect(() => {
    simConfigRef.current = simConfig;
  }, [simConfig]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  // Subscribe to Firebase Auth (or local offline user) & load saved runs
  useEffect(() => {
    const unsub = subscribeToAuth((nextUser) => {
      setUser(nextUser);
      void loadBenchRuns(nextUser).then((runs) => setSavedRuns(runs));
    });
    return () => unsub();
  }, []);

  const stopCustomDemoStream = useCallback(() => {
    if (customDemoTimerRef.current !== null) {
      window.clearInterval(customDemoTimerRef.current);
      customDemoTimerRef.current = null;
    }
    setCustomDemoRunning(false);
  }, []);

  // Cleanup serial port & custom demo timer on unmount
  useEffect(() => {
    const mgr = serialManagerRef.current;
    return () => {
      if (customDemoTimerRef.current !== null) {
        window.clearInterval(customDemoTimerRef.current);
      }
      void mgr.disconnect();
    };
  }, []);

  // Derived stats
  const channelStats = useMemo(
    () => computeChannelStats(frames, channels),
    [frames, channels]
  );

  const streamHealth = useMemo(
    () =>
      computeStreamHealth(
        frames,
        totalFrames,
        droppedFrames,
        universalFallbackActive || boardProfile.usesUniversalParser
          ? 'universal-fallback'
          : 'board-preset',
        lastDetectedFormat
      ),
    [
      frames,
      totalFrames,
      droppedFrames,
      universalFallbackActive,
      boardProfile.usesUniversalParser,
      lastDetectedFormat,
    ]
  );

  const stabilityMetrics = useMemo(
    () => controlEngineRef.current.computeStabilityMetrics(controlConfig),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controlHistory, controlConfig]
  );

  // Process any incoming TelemetryFrame (from simulator or serial)
  const ingestFrame = useCallback((frame: TelemetryFrame) => {
    setFrames((prev) => {
      const next = [...prev, frame];
      return next.length > MAX_BUFFER_FRAMES
        ? next.slice(next.length - MAX_BUFFER_FRAMES)
        : next;
    });
    setTotalFrames((prev) => prev + 1);

    // Step control loop on target channel (or fallback to first numeric channel in frame)
    const cfg = controlConfigRef.current;
    let pv = frame.values[cfg.targetChannelId];
    if (typeof pv !== 'number' || !Number.isFinite(pv)) {
      const firstKey = Object.keys(frame.values)[0];
      pv = firstKey ? frame.values[firstKey] : NaN;
    }

    if (Number.isFinite(pv)) {
      const sample = controlEngineRef.current.step(pv, frame.timestamp, cfg);
      lastControlOutputRef.current = sample.output;
      setControlHistory([...controlEngineRef.current.getHistory()]);
    }
  }, []);

  // Process raw serial line (live Web Serial OR manual test injector)
  const handleIncomingSerialLine = useCallback(
    (line: string) => {
      const parsed = parseSerialLine(
        line,
        channelsRef.current,
        boardProfileRef.current
      );

      rawLogIdRef.current += 1;
      const entry: SerialRawLogEntry = {
        id: rawLogIdRef.current,
        timestamp: Date.now(),
        line,
        parsedCount: Object.keys(parsed.values).length,
        format: hilPlantActiveRef.current ? `usb-rx:${parsed.format}` : parsed.format,
        triggeredFallback: parsed.triggeredUniversalFallback,
      };
      setRawLogs((prev) => {
        const next = [...prev, entry];
        return next.length > MAX_RAW_LOGS
          ? next.slice(next.length - MAX_RAW_LOGS)
          : next;
      });

      // When HIL Virtual Plant Loop is active alongside USB serial, keep logging
      // incoming USB lines above while letting the closed-loop virtual plant drive the chart.
      if (hilPlantActiveRef.current) return;

      if (!parsed.valid) return;

      if (parsed.triggeredUniversalFallback) {
        setUniversalFallbackActive(true);
        setAutoScale(true);
      }

      const hasOnlyUnusedPresets =
        channelsRef.current.length > 0 &&
        channelsRef.current.every((c) => !c.autoCreated) &&
        (parsed.format === 'kv' || parsed.format === 'json') &&
        !parsed.discoveredKeys.some((dk) =>
          channelsRef.current.some((c) => c.key === dk.key || c.id === dk.key)
        );

      const merged = mergeDiscoveredChannels(
        channelsRef.current,
        parsed.discoveredKeys,
        hasOnlyUnusedPresets
      );
      if (merged !== channelsRef.current) {
        channelsRef.current = merged;
        setChannels(merged);
        // If current targetChannelId doesn't exist in merged channels, bind to first
        if (!merged.some((c) => c.id === controlConfigRef.current.targetChannelId) && merged[0]) {
          setControlConfig((prev) => ({ ...prev, targetChannelId: merged[0].id }));
        }
      }

      setLastDetectedFormat(parsed.format);
      serialSeqRef.current += 1;

      ingestFrame({
        timestamp: Date.now(),
        seq: serialSeqRef.current,
        values: parsed.values,
        rawLine: line,
        source: 'serial',
        parserFormat: parsed.format,
      });
    },
    [ingestFrame]
  );

  // Built-in Simulator / HIL Virtual Plant loop
  useEffect(() => {
    const shouldRunPlant =
      (sourceMode === 'simulator' || hilPlantActive) && simRunning;
    if (!shouldRunPlant) return;

    const intervalMs = Math.max(
      16,
      Math.round(1000 / Math.max(simConfig.sampleRateHz, 5))
    );

    const timer = window.setInterval(() => {
      const cfg = simConfigRef.current;
      const frame = simulatorRef.current.step(
        cfg,
        lastControlOutputRef.current,
        Date.now()
      );

      if (!frame) {
        setDroppedFrames((prev) => prev + 1);
        return;
      }

      if (frame.rawLine && !hilPlantActiveRef.current) {
        rawLogIdRef.current += 1;
        setRawLogs((prev) => {
          const next = [
            ...prev,
            {
              id: rawLogIdRef.current,
              timestamp: frame.timestamp,
              line: frame.rawLine!,
              parsedCount: Object.keys(frame.values).length,
              format: 'simulator',
              triggeredFallback: false,
            },
          ];
          return next.length > MAX_RAW_LOGS
            ? next.slice(next.length - MAX_RAW_LOGS)
            : next;
        });
      }

      setLastDetectedFormat(
        hilPlantActiveRef.current ? `d2a:${cfg.preset}` : `sim:${cfg.preset}`
      );
      ingestFrame(frame);
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [sourceMode, hilPlantActive, simRunning, simConfig.sampleRateHz, ingestFrame]);

  // Board selector handler
  const handleSelectBoard = (id: BoardProfileId) => {
    const profile = BOARD_PROFILES[id];
    setBoardProfileId(id);
    setBaudRate(profile.defaultBaudRate);
    setVoltageRef(profile.voltageRef);
    setUniversalFallbackActive(profile.usesUniversalParser);

    if (profile.usesUniversalParser) {
      setAutoScale(true);
    }

    if (sourceMode === 'serial' && !hilPlantActive) {
      const nextChannels = createChannelsFromPresets(profile.presetChannels);
      channelsRef.current = nextChannels;
      setChannels(nextChannels);
      if (nextChannels[0]) {
        setControlConfig((prev) => ({
          ...prev,
          targetChannelId: nextChannels[0].id,
        }));
      }
    }

    showToast(`Switched board profile to ${profile.name}`);
  };

  // Switch between Simulator and Live Web Serial
  const handleChangeSourceMode = (mode: 'simulator' | 'serial') => {
    if (mode === sourceMode) return;
    stopCustomDemoStream();
    setActiveScenario(null);
    setSourceMode(mode);
    setSerialError(null);
    controlEngineRef.current.reset();
    lastControlOutputRef.current = 0;
    setControlHistory([]);
    setFrames([]);
    setTotalFrames(0);
    setDroppedFrames(0);

    if (mode === 'simulator') {
      setHilPlantEnabled(false);
      hilPlantActiveRef.current = false;
      void serialManagerRef.current.disconnect().then(() => {
        setSerialConnected(false);
        setSerialPortLabel('Disconnected');
      });
      const presetMeta = SIMULATOR_PRESETS[simConfig.preset];
      channelsRef.current = presetMeta.channels;
      setChannels(presetMeta.channels);
      setControlConfig(
        getDefaultControlConfig(
          simConfig.preset,
          presetMeta.defaultControlChannel
        )
      );
      simulatorRef.current.reset(simConfig.preset);
      setUniversalFallbackActive(boardProfile.usesUniversalParser);
    } else {
      const nextChannels = createChannelsFromPresets(
        boardProfile.presetChannels
      );
      channelsRef.current = nextChannels;
      setChannels(nextChannels);
      setControlConfig(
        getDefaultControlConfig('generic', nextChannels[0]?.id ?? 'ch1')
      );
      setLastDetectedFormat('awaiting-serial');
    }
  };

  // Switch Simulator preset
  const handleChangeSimPreset = (preset: SimulatorPresetId) => {
    stopCustomDemoStream();
    setActiveScenario(null);
    const meta = SIMULATOR_PRESETS[preset];
    setSimConfig((prev) => ({ ...prev, preset }));
    simulatorRef.current.reset(preset);
    controlEngineRef.current.reset();
    lastControlOutputRef.current = 0;
    setControlHistory([]);
    setFrames([]);
    setTotalFrames(0);
    setDroppedFrames(0);
    channelsRef.current = meta.channels;
    setChannels(meta.channels);
    setControlConfig(
      getDefaultControlConfig(preset, meta.defaultControlChannel)
    );
    showToast(`Simulator preset: ${meta.name}`);
  };

  // Web Serial Connect / Disconnect
  const handleConnectSerial = async () => {
    stopCustomDemoStream();
    setSerialError(null);
    await serialManagerRef.current.connect(baudRate, {
      onLine: (line) => handleIncomingSerialLine(line),
      onDisconnect: () => {
        setSerialConnected(false);
        setSerialPortLabel('Disconnected');
        setHilPlantEnabled(false);
        hilPlantActiveRef.current = false;
      },
      onError: (msg) => {
        setSerialError(msg);
      },
    });
    if (serialManagerRef.current.isConnected()) {
      setSerialConnected(true);
      setSerialPortLabel(serialManagerRef.current.getPortLabel());
      showToast(`Connected at ${baudRate} baud`);
    }
  };

  const handleDisconnectSerial = async () => {
    await serialManagerRef.current.disconnect();
    setSerialConnected(false);
    setSerialPortLabel('Disconnected');
    setHilPlantEnabled(false);
    hilPlantActiveRef.current = false;
    showToast('Serial port disconnected');
  };

  const handleToggleHilPlant = () => {
    if (!serialConnected) return;
    const nextEnabled = !hilPlantEnabled;
    setHilPlantEnabled(nextEnabled);
    hilPlantActiveRef.current = nextEnabled;
    controlEngineRef.current.reset();
    lastControlOutputRef.current = 0;
    setControlHistory([]);
    setFrames([]);
    setTotalFrames(0);
    setDroppedFrames(0);

    if (nextEnabled) {
      const meta = SIMULATOR_PRESETS[simConfig.preset];
      channelsRef.current = meta.channels;
      setChannels(meta.channels);
      simulatorRef.current.reset(simConfig.preset);
      const pidCfg = getDefaultControlConfig(
        simConfig.preset,
        meta.defaultControlChannel
      );
      controlConfigRef.current = pidCfg;
      setControlConfig(pidCfg);
      setSimRunning(true);
      setUniversalFallbackActive(false);
      setLastDetectedFormat(`d2a:${simConfig.preset}`);
      showToast('Digital to Analog Plant enabled alongside live USB serial');
    } else {
      const nextChannels = createChannelsFromPresets(boardProfile.presetChannels);
      channelsRef.current = nextChannels;
      setChannels(nextChannels);
      const genericCfg = getDefaultControlConfig(
        'generic',
        nextChannels[0]?.id ?? 'ch1'
      );
      controlConfigRef.current = genericCfg;
      setControlConfig(genericCfg);
      setUniversalFallbackActive(boardProfile.usesUniversalParser);
      setLastDetectedFormat('live-serial');
      showToast('Digital to Analog Plant off — plotting direct USB serial telemetry');
    }
  };

  const handleSendSerialCommand = async (cmd: string) => {
    try {
      await serialManagerRef.current.sendLine(cmd);
      showToast(`TX sent: ${cmd}`);
    } catch (err) {
      setSerialError(
        err instanceof Error ? err.message : 'Failed to write to serial port.'
      );
    }
  };

  // Channel visibility & rename
  const handleToggleChannel = (channelId: string) => {
    setChannels((prev) =>
      prev.map((c) => (c.id === channelId ? { ...c, visible: !c.visible } : c))
    );
  };

  const handleRenameChannel = (
    channelId: string,
    label: string,
    unit: string
  ) => {
    setChannels((prev) =>
      prev.map((c) => (c.id === channelId ? { ...c, label, unit } : c))
    );
  };

  const handleRemoveChannel = (channelId: string) => {
    setChannels((prev) => {
      const next = prev.filter((c) => c.id !== channelId);
      channelsRef.current = next;
      if (controlConfigRef.current.targetChannelId === channelId && next[0]) {
        const patched = {
          ...controlConfigRef.current,
          targetChannelId: next[0].id,
        };
        controlConfigRef.current = patched;
        setControlConfig(patched);
      }
      return next;
    });
  };

  // Control loop helpers
  const handleChangeControlConfig = useCallback(
    (patch: Partial<ControlLoopConfig>) => {
      setControlConfig((prev) => {
        const next: ControlLoopConfig = { ...prev, ...patch };
        controlConfigRef.current = next;
        return next;
      });
      if (
        patch.kp !== undefined ||
        patch.ki !== undefined ||
        patch.kd !== undefined ||
        patch.setpoint !== undefined ||
        patch.mode !== undefined
      ) {
        controlEngineRef.current.onGainsChanged();
      }
    },
    []
  );

  const handleResetControlLoop = () => {
    controlEngineRef.current.reset();
    lastControlOutputRef.current = 0;
    setControlHistory([]);
  };

  // Gemini Diagnostics
  const buildDiagnoseInput = () => ({
    apiKeyOverride,
    boardProfile,
    boardNotes,
    baudRate,
    voltageRef,
    sourceMode,
    channels,
    channelStats,
    streamHealth,
    controlConfig,
    stabilityMetrics,
    recentRawLines: rawLogs,
    userSymptomNote,
    photo: photoAttachment,
  });

  const handleRunGeminiDiagnostics = async () => {
    setDiagnosing(true);
    setDiagnosticError(null);
    try {
      const report = await diagnoseWithGemini(buildDiagnoseInput());
      setDiagnosticReport(report);
      showToast('Gemini root-cause report ready');
    } catch (err) {
      setDiagnosticError(
        err instanceof Error
          ? err.message
          : 'Gemini diagnostic request failed.'
      );
    } finally {
      setDiagnosing(false);
    }
  };

  const handleRunLocalFallbackDiagnostics = () => {
    setDiagnosticError(null);
    const report = runLocalHeuristicDiagnosis(buildDiagnoseInput());
    setDiagnosticReport(report);
    showToast('Offline heuristic report generated');
  };

  const handleApplySuggestedPid = (patch: SuggestedPidPatch) => {
    setControlConfig((prev) => {
      const nextConfig: ControlLoopConfig = {
        ...prev,
        mode: 'pid',
        kp: patch.kp ?? prev.kp,
        ki: patch.ki ?? prev.ki,
        kd: patch.kd ?? prev.kd,
      };
      controlConfigRef.current = nextConfig;
      return nextConfig;
    });
    controlEngineRef.current.reset();
    lastControlOutputRef.current = 0;
    setControlHistory([]);

    if (sourceMode === 'simulator' || hilPlantActive) {
      setSimConfig((prev) => {
        const nextSim: SimulatorConfig = {
          ...prev,
          noiseLevel: Math.min(prev.noiseLevel, 0.12),
          dropoutRate: Math.min(prev.dropoutRate, 0),
          glitchRate: Math.min(prev.glitchRate, 0),
          closedLoopFeedback: true,
        };
        simConfigRef.current = nextSim;
        return nextSim;
      });
      setDroppedFrames(0);
      setTotalFrames(0);
    }
    showToast(
      hilPlantActive
        ? 'Applied suggested PID gains to Digital to Analog Plant'
        : 'Applied suggested PID gains — watch the loop stabilize'
    );
  };

  // Firebase / Local Vault handlers
  const handleSignInGoogle = async () => {
    setAuthError(null);
    try {
      const u = await signInWithGoogleBench();
      setUser(u);
      const runs = await loadBenchRuns(u);
      setSavedRuns(runs);
      showToast('Signed in with Google');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed');
    }
  };

  const handleSignInGuest = async () => {
    setAuthError(null);
    try {
      const u = await signInAnonymouslyBench();
      setUser(u);
      const runs = await loadBenchRuns(u);
      setSavedRuns(runs);
      showToast('Signed in to guest sync session');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Guest sign-in failed');
    }
  };

  const handleSignOut = async () => {
    await signOutBench();
    setUser(null);
    const runs = await loadBenchRuns(null);
    setSavedRuns(runs);
    showToast('Signed out');
  };

  const handleSaveRun = async (name: string) => {
    setSavingRun(true);
    try {
      const saved = await saveBenchRun(
        {
          id: `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name,
          createdAt: new Date().toISOString(),
          boardProfileId,
          boardNotes,
          baudRate,
          voltageRef,
          simulatorPreset: sourceMode === 'simulator' ? simConfig.preset : undefined,
          channels,
          controlConfig,
          channelStats,
          streamHealth,
          stabilityMetrics,
          recentFrames: frames.slice(-60),
          latestDiagnosis: diagnosticReport,
        },
        user
      );
      setSavedRuns((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
      showToast(
        saved.storageBackend === 'firebase'
          ? `Saved "${saved.name}" to Firestore`
          : `Saved "${saved.name}" locally`
      );
    } finally {
      setSavingRun(false);
    }
  };

  const handleLoadRun = (run: SavedBenchRun) => {
    setBoardProfileId(run.boardProfileId);
    setBoardNotes(run.boardNotes);
    setBaudRate(run.baudRate);
    setVoltageRef(run.voltageRef);
    setChannels(run.channels);
    channelsRef.current = run.channels;
    setControlConfig(run.controlConfig);
    setFrames(run.recentFrames);
    setDiagnosticReport(run.latestDiagnosis ?? null);
    if (run.simulatorPreset) {
      setSimConfig((prev) => ({ ...prev, preset: run.simulatorPreset! }));
    }
    controlEngineRef.current.reset();
    setControlHistory([]);
    showToast(`Loaded "${run.name}"`);
  };

  const handleDeleteRun = async (runId: string) => {
    await deleteBenchRun(runId, user);
    setSavedRuns((prev) => prev.filter((r) => r.id !== runId));
    showToast('Deleted saved run');
  };

  const handleExportCsv = () => {
    if (frames.length === 0) {
      showToast('No frames to export yet');
      return;
    }
    const headers = ['timestamp_ms', 'seq', ...channels.map((c) => c.key)];
    const rows = frames.map((f) =>
      [f.timestamp, f.seq, ...channels.map((c) => f.values[c.key] ?? '')].join(',')
    );
    downloadBlob(
      [headers.join(','), ...rows].join('\n'),
      `sensorbench-${boardProfileId}-${Date.now()}.csv`,
      'text/csv;charset=utf-8'
    );
    showToast('Exported telemetry CSV');
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      boardProfile,
      boardNotes,
      baudRate,
      voltageRef,
      channels,
      channelStats,
      streamHealth,
      controlConfig,
      stabilityMetrics,
      latestDiagnosis: diagnosticReport,
      frames: frames.slice(-200),
    };
    downloadBlob(
      JSON.stringify(payload, null, 2),
      `sensorbench-session-${Date.now()}.json`,
      'application/json'
    );
    showToast('Exported session JSON');
  };

  // One-Click Guided Demo Scenarios ("Try a Live Problem")
  const handleSelectQuickDemo = useCallback(
    (scenario: QuickDemoScenarioId) => {
      stopCustomDemoStream();
      setActiveScenario(scenario);
      setDiagnosticReport(null);
      setDiagnosticError(null);
      controlEngineRef.current.reset();
      lastControlOutputRef.current = 0;
      setControlHistory([]);
      setFrames([]);
      setTotalFrames(0);
      setDroppedFrames(0);

      if (scenario === 'wobbly-line-robot') {
        const keepUsbHil = serialManagerRef.current.isConnected();
        if (!keepUsbHil) {
          void serialManagerRef.current.disconnect().then(() => {
            setSerialConnected(false);
            setSerialPortLabel('Disconnected');
          });
          const esp = BOARD_PROFILES.esp32;
          setBoardProfileId('esp32');
          setBaudRate(esp.defaultBaudRate);
          setVoltageRef(esp.voltageRef);
          setSourceMode('simulator');
        } else {
          setSourceMode('serial');
          setHilPlantEnabled(true);
          hilPlantActiveRef.current = true;
        }
        setBoardNotes('5-channel IR line follower with high Kp oscillation test');
        setUniversalFallbackActive(false);
        setShowRawLog(false);

        const meta = SIMULATOR_PRESETS['line-array'];
        channelsRef.current = meta.channels;
        setChannels(meta.channels);
        simulatorRef.current.reset('line-array');
        simulatorRef.current.triggerBump(1.25);

        const nextSim: SimulatorConfig = {
          preset: 'line-array',
          sampleRateHz: 25,
          noiseLevel: 0.2,
          dropoutRate: 0,
          glitchRate: 0.01,
          disturbanceActive: true,
          closedLoopFeedback: true,
        };
        simConfigRef.current = nextSim;
        setSimConfig(nextSim);
        setSimRunning(true);

        const aggressivePid: ControlLoopConfig = {
          ...getDefaultControlConfig('line-array', 'line_err'),
          kp: 9.5,
          ki: 3.1,
          kd: 0.0,
          setpoint: 0,
        };
        controlConfigRef.current = aggressivePid;
        setControlConfig(aggressivePid);
        setUserSymptomNote(
          'Line-following robot oscillates rapidly across the track and overshoots the target centerline.'
        );
        showToast(
          keepUsbHil
            ? 'Loaded "Wobbly Line Robot" into Digital to Analog Plant (USB stays connected)'
            : 'Loaded "Wobbly Line Robot" — notice the oscillation, then click Fix with AI'
        );
        return;
      }

      if (scenario === 'glitchy-sonar') {
        const keepUsbHil = serialManagerRef.current.isConnected();
        if (!keepUsbHil) {
          void serialManagerRef.current.disconnect().then(() => {
            setSerialConnected(false);
            setSerialPortLabel('Disconnected');
          });
          const nano = BOARD_PROFILES['arduino-nano'];
          setBoardProfileId('arduino-nano');
          setBaudRate(nano.defaultBaudRate);
          setVoltageRef(nano.voltageRef);
          setSourceMode('simulator');
        } else {
          setSourceMode('serial');
          setHilPlantEnabled(true);
          hilPlantActiveRef.current = true;
        }
        setBoardNotes('HC-SR04 ultrasonic module with multipath spikes & dropouts');
        setUniversalFallbackActive(false);
        setShowRawLog(false);

        const meta = SIMULATOR_PRESETS['sonar-obstacle'];
        channelsRef.current = meta.channels;
        setChannels(meta.channels);
        simulatorRef.current.reset('sonar-obstacle');

        const nextSim: SimulatorConfig = {
          preset: 'sonar-obstacle',
          sampleRateHz: 25,
          noiseLevel: 0.48,
          dropoutRate: 0.14,
          glitchRate: 0.12,
          disturbanceActive: false,
          closedLoopFeedback: true,
        };
        simConfigRef.current = nextSim;
        setSimConfig(nextSim);
        setSimRunning(true);

        const sonarPid = getDefaultControlConfig('sonar-obstacle', 'dist_cm');
        controlConfigRef.current = sonarPid;
        setControlConfig(sonarPid);
        setUserSymptomNote(
          'Ultrasonic sonar distance readings have sudden multipath spikes and frequent dropped packets.'
        );
        showToast(
          keepUsbHil
            ? 'Loaded "Glitchy Sonar Sensor" into Digital to Analog Plant (USB stays connected)'
            : 'Loaded "Glitchy Sonar Sensor" — watch the red dropout markers & spikes'
        );
        return;
      }

      // Custom Unknown Board ('Other' Auto-Detect)
      setHilPlantEnabled(false);
      hilPlantActiveRef.current = false;
      void serialManagerRef.current.disconnect().then(() => {
        setSerialConnected(false);
        setSerialPortLabel('Disconnected');
      });
      const other = BOARD_PROFILES.other;
      setBoardProfileId('other');
      boardProfileRef.current = other;
      setBaudRate(other.defaultBaudRate);
      setVoltageRef(other.voltageRef);
      setBoardNotes(
        'Custom unknown MCU breadboard streaming mixed key:value UART telemetry (dist, temp, err, pwm)'
      );
      setUniversalFallbackActive(true);
      setAutoScale(true);
      setShowRawLog(true);
      setSourceMode('serial');
      setSimRunning(false);

      // Start empty so judges watch channels auto-discover in real time
      channelsRef.current = [];
      setChannels([]);
      const customPid: ControlLoopConfig = {
        ...getDefaultControlConfig('generic', 'err'),
        setpoint: 0,
        kp: 0.75,
        ki: 0.05,
        kd: 0.05,
      };
      controlConfigRef.current = customPid;
      setControlConfig(customPid);
      setUserSymptomNote(
        'Connected an unrecognized custom board — verify auto-detected channels (dist, temp, err, pwm) and persistent tracking offset.'
      );

      // Feed the exact showcase line immediately, then stream realistic closed-loop frames
      customDemoTickRef.current = 0;
      customDemoErrRef.current = -9;
      customDemoVelRef.current = 0;
      handleIncomingSerialLine('dist:28.4, temp:36.2, err:-9, pwm:165');

      setCustomDemoRunning(true);
      customDemoTimerRef.current = window.setInterval(() => {
        customDemoTickRef.current += 1;
        const dt = 0.26;
        const t = customDemoTickRef.current * dt;

        // Second-order response so tuning PID gains genuinely drives custom board `err` to 0
        const loadBias = -7.5;
        const u = lastControlOutputRef.current;
        const accel = u * 0.85 - customDemoVelRef.current * 2.2 + loadBias;
        customDemoVelRef.current += accel * dt;
        customDemoErrRef.current = Math.min(
          40,
          Math.max(-40, customDemoErrRef.current + customDemoVelRef.current * dt)
        );

        const noisyErr =
          customDemoErrRef.current + (Math.random() - 0.5) * 0.5;
        const dist = (
          28.4 +
          noisyErr * 0.45 +
          Math.sin(t * 0.5) * 1.2 +
          (Math.random() - 0.5) * 0.4
        ).toFixed(1);
        const temp = (
          36.2 +
          Math.sin(t * 0.3) * 0.5 +
          (Math.random() - 0.5) * 0.15
        ).toFixed(1);
        const errStr = noisyErr.toFixed(1);
        const pwm = Math.round(
          Math.min(255, Math.max(0, 150 + u * 1.05 + (Math.random() - 0.5) * 3))
        );
        const raw =
          customDemoTickRef.current % 4 === 0
            ? `[${customDemoTickRef.current * 260}ms] dist:${dist} temp:${temp} err:${errStr} pwm:${pwm}`
            : `dist:${dist}, temp:${temp}, err:${errStr}, pwm:${pwm}`;
        handleIncomingSerialLine(raw);
      }, 260);

      showToast(
        'Auto-detected "Other" custom board stream — 4 channels created automatically'
      );
    },
    [stopCustomDemoStream, handleIncomingSerialLine, showToast]
  );

  // Direct "Fix with AI" action from the Live Health Banner
  const handleFixWithAI = () => {
    const el = document.getElementById('gemini-diagnostics');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    void handleRunGeminiDiagnostics();
  };

  // Context for the isolated ChallengeExtensionSlot
  const extensionContext: ChallengeExtensionContext = useMemo(
    () => ({
      boardProfile,
      boardNotes,
      sourceMode,
      isStreaming:
        sourceMode === 'simulator'
          ? simRunning
          : serialConnected || customDemoRunning,
      channels,
      latestFrame: frames.length > 0 ? frames[frames.length - 1] : null,
      frames,
      channelStats,
      streamHealth,
      controlConfig,
      latestControlSample:
        controlHistory.length > 0
          ? controlHistory[controlHistory.length - 1]
          : null,
      stabilityMetrics,
      latestDiagnosis: diagnosticReport,
      injectControlPatch: handleChangeControlConfig,
      injectRawLine: handleIncomingSerialLine,
    }),
    [
      boardProfile,
      boardNotes,
      sourceMode,
      simRunning,
      serialConnected,
      customDemoRunning,
      channels,
      frames,
      channelStats,
      streamHealth,
      controlConfig,
      controlHistory,
      stabilityMetrics,
      diagnosticReport,
      handleChangeControlConfig,
      handleIncomingSerialLine,
    ]
  );

  const isLiveStreaming =
    sourceMode === 'simulator'
      ? simRunning
      : serialConnected || customDemoRunning;

  return (
    <div className="min-h-screen bg-bench-950 text-slate-100 flex flex-col">
      {/* Top Studio Navbar */}
      <header className="sticky top-0 z-30 border-b border-bench-700/80 bg-bench-950/90 backdrop-blur-md">
        <div className="mx-auto max-w-[1600px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-violet-500 text-slate-950 shadow-md shadow-cyan-500/20">
              <Activity className="h-5 w-5 stroke-[2.5]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">
                  SensorBench Studio
                </h1>
                <span className="rounded-md bg-cyan-500/15 border border-cyan-400/35 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-cyan-300">
                  BuilderSpace
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Real-Time Multi-Sensor Telemetry · PID Control Tuner · Gemini AI
                Diagnostics
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex items-center gap-1.5 rounded-lg bg-bench-900 border border-bench-700 px-2.5 py-1.5 font-mono text-[11px]">
              <span
                className={`h-2 w-2 rounded-full ${
                  isLiveStreaming
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-slate-500'
                }`}
              />
              <span className="text-slate-200">
                {serialConnected
                  ? 'USB CONNECTED · LIVE SERIAL'
                  : sourceMode === 'simulator'
                    ? simRunning
                      ? 'SIM LIVE'
                      : 'SIM PAUSED'
                    : customDemoRunning
                      ? 'CUSTOM DEMO'
                      : 'SERIAL IDLE'}
              </span>
              {hilPlantActive && (
                <span className="rounded bg-violet-500/25 border border-violet-400/45 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-violet-200">
                  DIGITAL TO ANALOG PLANT
                </span>
              )}
              <span className="text-slate-500">·</span>
              <span className="text-cyan-300">
                {streamHealth.sampleRateHz.toFixed(1)} Hz
              </span>
            </div>

            <div className="hidden md:inline-flex items-center gap-1.5 rounded-lg bg-bench-900 border border-bench-700 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
              <Cpu className="h-3.5 w-3.5 text-cyan-400" />
              {boardProfile.shortLabel} ({voltageRef}V)
            </div>

            <div className="hidden lg:inline-flex items-center gap-1.5 rounded-lg bg-bench-900 border border-bench-700 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
              <Radio className="h-3.5 w-3.5 text-emerald-400" />
              {channels.filter((c) => c.visible).length}/{channels.length} ch
            </div>

            <button
              type="button"
              onClick={() => setShowHowItWorks(true)}
              className="bench-btn-secondary border-cyan-500/35 text-cyan-200 hover:text-white"
              title="Open 3-step quick guide & judge walkthrough"
            >
              <HelpCircle className="h-3.5 w-3.5 text-cyan-400" />
              How It Works
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4 flex flex-col gap-4">
        {/* One-Click Guided Demo Scenarios ("Try a Live Problem") */}
        <QuickDemoBar
          activeScenario={activeScenario}
          onSelectScenario={handleSelectQuickDemo}
        />

        {/* Board Selector, Web Serial & Simulator Bar (Advanced Controls collapsed by default) */}
        <BoardAndSourceBar
          boardProfile={boardProfile}
          boardNotes={boardNotes}
          baudRate={baudRate}
          voltageRef={voltageRef}
          sourceMode={sourceMode}
          simRunning={simRunning}
          simConfig={simConfig}
          serialConnected={serialConnected}
          serialPortLabel={serialPortLabel}
          serialError={serialError}
          hilPlantEnabled={hilPlantEnabled}
          showRawLog={showRawLog}
          rawLogs={rawLogs}
          universalFallbackActive={
            universalFallbackActive || boardProfile.usesUniversalParser
          }
          customDemoRunning={customDemoRunning}
          onSelectBoard={handleSelectBoard}
          onChangeBoardNotes={setBoardNotes}
          onChangeBaudRate={setBaudRate}
          onChangeVoltageRef={setVoltageRef}
          onChangeSourceMode={handleChangeSourceMode}
          onToggleSimRunning={() => setSimRunning((prev) => !prev)}
          onToggleHilPlant={handleToggleHilPlant}
          onStopCustomDemo={stopCustomDemoStream}
          onChangeSimPreset={handleChangeSimPreset}
          onChangeSimConfig={(patch) =>
            setSimConfig((prev) => ({ ...prev, ...patch }))
          }
          onConnectSerial={handleConnectSerial}
          onDisconnectSerial={handleDisconnectSerial}
          onToggleRawLog={() => setShowRawLog((prev) => !prev)}
          onInjectTestLine={handleIncomingSerialLine}
          onSendSerialCommand={handleSendSerialCommand}
        />

        {/* Plain-English Status & Health Banner ("What's Happening Right Now") */}
        <LiveHealthBanner
          isStreaming={isLiveStreaming}
          channels={channels}
          channelStats={channelStats}
          streamHealth={streamHealth}
          stabilityMetrics={stabilityMetrics}
          targetChannelId={controlConfig.targetChannelId}
          universalFallbackActive={
            universalFallbackActive || boardProfile.usesUniversalParser
          }
          diagnosing={diagnosing}
          onFixWithAI={handleFixWithAI}
        />

        {/* Primary Telemetry Oscilloscope */}
        <TelemetryChart
          frames={frames}
          channels={channels}
          channelStats={channelStats}
          streamHealth={streamHealth}
          hilPlantActive={hilPlantActive}
          autoScale={autoScale}
          onAutoScaleChange={setAutoScale}
          onToggleChannel={handleToggleChannel}
          onRenameChannel={handleRenameChannel}
          onRemoveChannel={handleRemoveChannel}
          onClearBuffer={() => {
            setFrames([]);
            setTotalFrames(0);
            setDroppedFrames(0);
          }}
        />

        {/* Two-column Control Loop + Gemini AI Diagnostics */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          <div className="xl:col-span-6">
            <ControlLoopPanel
              channels={channels}
              config={controlConfig}
              history={controlHistory}
              metrics={stabilityMetrics}
              sourceMode={sourceMode}
              closedLoopFeedback={simConfig.closedLoopFeedback}
              hilPlantActive={hilPlantActive}
              onChangeConfig={handleChangeControlConfig}
              onResetLoop={handleResetControlLoop}
              onTriggerBump={() => {
                simulatorRef.current.triggerBump(
                  Math.random() > 0.5 ? 1 : -1
                );
                showToast('Injected step disturbance into plant');
              }}
            />
          </div>

          <div
            id="gemini-diagnostics"
            className="xl:col-span-6 flex flex-col gap-4 scroll-mt-16"
          >
            <GeminiDiagnosticsPanel
              report={diagnosticReport}
              loading={diagnosing}
              error={diagnosticError}
              apiKeyOverride={apiKeyOverride}
              userSymptomNote={userSymptomNote}
              photo={photoAttachment}
              onApiKeyOverrideChange={setApiKeyOverride}
              onSymptomNoteChange={setUserSymptomNote}
              onPhotoChange={setPhotoAttachment}
              onRunGemini={handleRunGeminiDiagnostics}
              onRunLocalFallback={handleRunLocalFallbackDiagnostics}
              onApplySuggestedPid={handleApplySuggestedPid}
            />

            <RunsVaultPanel
              firebaseStatus={firebaseStatus}
              user={user}
              runs={savedRuns}
              saving={savingRun}
              authError={authError}
              onSignInGoogle={handleSignInGoogle}
              onSignInGuest={handleSignInGuest}
              onSignOut={handleSignOut}
              onSaveRun={handleSaveRun}
              onLoadRun={handleLoadRun}
              onDeleteRun={handleDeleteRun}
              onExportCsv={handleExportCsv}
              onExportJson={handleExportJson}
            />
          </div>
        </div>

        {/* Event-Day Isolated Challenge Extension Slot */}
        <ChallengeExtensionSlot context={extensionContext} />
      </main>

      {/* Subtle Footer */}
      <footer className="border-t border-bench-800/80 py-3 px-4 text-center text-[11px] text-slate-500">
        <div className="mx-auto max-w-[1600px] flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3 w-3 text-cyan-400" />
            SensorBench Studio · Web Serial + Built-In Simulator + PID Control +
            Gemini 2.5 Flash + Firebase Hosting Ready
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            <Github className="h-3 w-3" /> BuilderSpace Challenge Architecture
          </span>
        </div>
      </footer>

      {/* Judge / Pitch Guide Modal */}
      <HowItWorksModal
        open={showHowItWorks}
        onClose={() => setShowHowItWorks(false)}
        onStartDemo={() => handleSelectQuickDemo('wobbly-line-robot')}
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-4 right-4 z-50 rounded-lg border border-cyan-400/40 bg-bench-900/95 px-3.5 py-2 text-xs font-medium text-cyan-100 shadow-xl shadow-black/40 backdrop-blur">
          {toastMessage}
        </div>
      )}
    </div>
  );
}

function downloadBlob(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default App;
