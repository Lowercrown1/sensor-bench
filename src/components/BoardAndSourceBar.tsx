import React, { useState } from 'react';
import {
  Cpu,
  Usb,
  Radio,
  Play,
  Square,
  Terminal,
  Sparkles,
  Send,
  AlertTriangle,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  BAUD_RATES,
  BOARD_PROFILES,
  type BoardProfile,
  type BoardProfileId,
  type SerialRawLogEntry,
  type SimulatorConfig,
  type SimulatorPresetId,
} from '../types/telemetry';
import {
  SIMULATOR_PRESETS,
  isWebSerialSupported,
} from '../engine/serialAndSimEngine';

interface BoardAndSourceBarProps {
  boardProfile: BoardProfile;
  boardNotes: string;
  baudRate: number;
  voltageRef: number;
  sourceMode: 'simulator' | 'serial';
  simRunning: boolean;
  simConfig: SimulatorConfig;
  serialConnected: boolean;
  serialPortLabel: string;
  serialError: string | null;
  hilPlantEnabled: boolean;
  showRawLog: boolean;
  rawLogs: SerialRawLogEntry[];
  universalFallbackActive: boolean;
  customDemoRunning: boolean;
  onSelectBoard: (id: BoardProfileId) => void;
  onChangeBoardNotes: (notes: string) => void;
  onChangeBaudRate: (baud: number) => void;
  onChangeVoltageRef: (vref: number) => void;
  onChangeSourceMode: (mode: 'simulator' | 'serial') => void;
  onToggleSimRunning: () => void;
  onToggleHilPlant: () => void;
  onStopCustomDemo: () => void;
  onChangeSimPreset: (preset: SimulatorPresetId) => void;
  onChangeSimConfig: (patch: Partial<SimulatorConfig>) => void;
  onConnectSerial: () => void;
  onDisconnectSerial: () => void;
  onToggleRawLog: () => void;
  onInjectTestLine: (line: string) => void;
  onSendSerialCommand: (cmd: string) => void;
}

const SAMPLE_TEST_LINES = [
  { label: 'CSV (4 ch)', line: '518, 492, 610, 4.94' },
  { label: 'Key:Value', line: 'dist:28.4, temp:36.2, err:-9, pwm:165' },
  { label: 'Whitespace', line: '12.4   -4.8   99.1' },
  { label: 'JSON', line: '{"temp_c": 32.6, "pressure_kpa": 101.2, "err": -1.4}' },
  { label: 'Messy Debug', line: '[4820ms] WARN sensorA 742 raw | motor_ma 315.5' },
];

export const BoardAndSourceBar: React.FC<BoardAndSourceBarProps> = ({
  boardProfile,
  boardNotes,
  baudRate,
  voltageRef,
  sourceMode,
  simRunning,
  simConfig,
  serialConnected,
  serialPortLabel,
  serialError,
  hilPlantEnabled,
  showRawLog,
  rawLogs,
  universalFallbackActive,
  customDemoRunning,
  onSelectBoard,
  onChangeBoardNotes,
  onChangeBaudRate,
  onChangeVoltageRef,
  onChangeSourceMode,
  onToggleSimRunning,
  onToggleHilPlant,
  onStopCustomDemo,
  onChangeSimPreset,
  onChangeSimConfig,
  onConnectSerial,
  onDisconnectSerial,
  onToggleRawLog,
  onInjectTestLine,
  onSendSerialCommand,
}) => {
  const [customLineInput, setCustomLineInput] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const webSerialOk = isWebSerialSupported();

  const handleInjectCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customLineInput.trim()) return;
    onInjectTestLine(customLineInput);
    setCustomLineInput('');
  };

  return (
    <section className="bench-panel p-4 flex flex-col gap-3">
      {/* Clean Primary Row: Board Selector + Source Switcher */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        {/* Board Selector */}
        <div className="lg:col-span-5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-200"
              title="Choose your microcontroller so SensorBench sets voltage limits, ADC range, and baud rate automatically"
            >
              <Cpu className="h-3.5 w-3.5 text-cyan-400" />
              Hardware Board
            </span>
            {universalFallbackActive && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-400/40 px-2 py-0.5 text-[10px] font-mono text-amber-300"
                title="Automatically extracts numbers from CSV, JSON, whitespace, or key:value serial streams"
              >
                <Sparkles className="h-3 w-3" /> Universal Auto-Parser Active
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(Object.keys(BOARD_PROFILES) as BoardProfileId[]).map((id) => {
              const p = BOARD_PROFILES[id];
              const active = boardProfile.id === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectBoard(id)}
                  title={p.description}
                  className={`rounded-lg border px-2.5 py-2 text-left transition ${
                    active
                      ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-100 shadow-sm shadow-cyan-500/10'
                      : 'bg-bench-950/80 border-bench-700/80 text-slate-300 hover:border-bench-600'
                  }`}
                >
                  <div className="text-xs font-semibold truncate">{p.shortLabel}</div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                    {id === 'other'
                      ? 'Any Format'
                      : `${p.voltageRef}V · ${p.defaultBaudRate}`}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Show free-text board notes immediately when "Other" is active so custom board UX is effortless */}
          {boardProfile.id === 'other' && (
            <input
              type="text"
              value={boardNotes}
              onChange={(e) => onChangeBoardNotes(e.target.value)}
              placeholder="Describe your custom board or wiring (shared with Gemini AI)..."
              className="bench-input w-full text-xs border-amber-400/50 bg-amber-950/15"
            />
          )}
        </div>

        {/* Source Mode: Simulator vs Live Web Serial */}
        <div className="lg:col-span-7 flex flex-col gap-2.5 lg:border-l lg:border-bench-700/70 lg:pl-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-bench-700 bg-bench-950 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => onChangeSourceMode('simulator')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition ${
                  sourceMode === 'simulator'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                Built-In Simulator
              </button>
              <button
                type="button"
                onClick={() => onChangeSourceMode('serial')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition ${
                  sourceMode === 'serial'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Usb className="h-3.5 w-3.5" />
                Live Web Serial
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className={`bench-btn text-[11px] border ${
                showAdvanced
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                  : 'bg-bench-800 text-slate-300 border-bench-700 hover:bg-bench-700'
              }`}
              title="Toggle Baud rate, Voltage Reference, Fault Injection, and Raw Serial Log"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Advanced Controls
              <span className="hidden sm:inline font-mono text-[10px] text-slate-400">
                ({baudRate} · {voltageRef}V)
              </span>
              {showAdvanced ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {sourceMode === 'simulator' ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 flex-1">
                {(Object.keys(SIMULATOR_PRESETS) as SimulatorPresetId[]).map(
                  (presetId) => {
                    const meta = SIMULATOR_PRESETS[presetId];
                    const active = simConfig.preset === presetId;
                    return (
                      <button
                        key={presetId}
                        type="button"
                        onClick={() => onChangeSimPreset(presetId)}
                        title={meta.subtitle}
                        className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                          active
                            ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-100'
                            : 'bg-bench-950/80 border-bench-700/70 text-slate-300 hover:border-bench-600'
                        }`}
                      >
                        <div className="text-[11px] font-semibold truncate">
                          {meta.name}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {meta.channels.length} live sensors
                        </div>
                      </button>
                    );
                  }
                )}
              </div>

              <button
                type="button"
                onClick={onToggleSimRunning}
                className={
                  simRunning ? 'bench-btn-danger py-2' : 'bench-btn-primary py-2'
                }
              >
                {simRunning ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" /> Pause Sim
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" /> Start Sim
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {serialConnected ? (
                  <>
                    <button
                      type="button"
                      onClick={onDisconnectSerial}
                      className="bench-btn-danger"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" /> Disconnect (
                      {serialPortLabel})
                    </button>

                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 px-2.5 py-1 text-[10px] font-mono font-semibold text-emerald-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      USB CONNECTED · LIVE SERIAL
                    </span>

                    <button
                      type="button"
                      onClick={onToggleHilPlant}
                      className={`bench-btn text-[11px] border ${
                        hilPlantEnabled
                          ? 'bg-violet-500/20 text-violet-200 border-violet-400/50'
                          : 'bg-bench-800 text-slate-300 border-bench-700 hover:bg-bench-700'
                      }`}
                      title="Run closed-loop Digital to Analog Plant simulation alongside your connected USB serial link"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      Digital to Analog Plant: {hilPlantEnabled ? 'ON' : 'OFF'}
                      {hilPlantEnabled && (
                        <span className="rounded bg-violet-500/30 px-1.5 py-0.5 text-[9px] font-mono uppercase text-violet-100">
                          DIGITAL TO ANALOG PLANT
                        </span>
                      )}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={onConnectSerial}
                    disabled={!webSerialOk}
                    className="bench-btn-primary"
                  >
                    <Usb className="h-3.5 w-3.5" /> Connect Serial Port ({baudRate}{' '}
                    baud)
                  </button>
                )}

                {customDemoRunning && (
                  <button
                    type="button"
                    onClick={onStopCustomDemo}
                    className="bench-btn-danger"
                  >
                    <Square className="h-3 w-3 fill-current" /> Stop Demo Stream
                  </button>
                )}

                {!webSerialOk && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Web Serial needs Chrome/Edge — use Simulator or Advanced
                    Controls to inject sample lines.
                  </span>
                )}
              </div>

              {serialConnected && hilPlantEnabled && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-violet-950/20 border border-violet-500/30 p-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 flex-1">
                    {(Object.keys(SIMULATOR_PRESETS) as SimulatorPresetId[]).map(
                      (presetId) => {
                        const meta = SIMULATOR_PRESETS[presetId];
                        const active = simConfig.preset === presetId;
                        return (
                          <button
                            key={presetId}
                            type="button"
                            onClick={() => onChangeSimPreset(presetId)}
                            title={meta.subtitle}
                            className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                              active
                                ? 'bg-violet-500/20 border-violet-400/50 text-violet-100'
                                : 'bg-bench-950/80 border-bench-700/70 text-slate-300 hover:border-bench-600'
                            }`}
                          >
                            <div className="text-[11px] font-semibold truncate">
                              {meta.name}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              D/A plant · {meta.channels.length} ch
                            </div>
                          </button>
                        );
                      }
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={onToggleSimRunning}
                    className={
                      simRunning
                        ? 'bench-btn-danger py-2'
                        : 'bench-btn-primary py-2'
                    }
                  >
                    {simRunning ? (
                      <>
                        <Square className="h-3.5 w-3.5 fill-current" /> Pause Plant
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" /> Run Plant
                      </>
                    )}
                  </button>
                </div>
              )}

              {serialError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-2.5 py-1.5 text-[11px] text-rose-200">
                  {serialError}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Advanced Controls Drawer (Baud, Vref, Notes, Fault Injection, Parser Test & Raw Log) */}
      {showAdvanced && (
        <div className="border-t border-bench-700/70 pt-3 flex flex-col gap-3">
          {/* Hardware Electrical & Serial Overrides */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center rounded-lg bg-bench-950/85 border border-bench-800 p-3">
            <div className="lg:col-span-6 flex flex-wrap items-center gap-3 text-[11px]">
              <label
                className="inline-flex items-center gap-1.5 text-slate-300"
                title="Serial communication speed in bits per second (must match your microcontroller Serial.begin value)"
              >
                <span className="text-slate-400">Baud Rate</span>
                <select
                  value={baudRate}
                  onChange={(e) => onChangeBaudRate(Number(e.target.value))}
                  className="bench-input py-1 text-[11px] font-mono"
                >
                  {BAUD_RATES.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>

              <label
                className="inline-flex items-center gap-1.5 text-slate-300"
                title="Analog voltage reference used by the board ADC (5.0V for Arduino Nano, 3.3V for ESP32)"
              >
                <span className="text-slate-400">Voltage Ref</span>
                <input
                  type="number"
                  step="0.1"
                  min="1.2"
                  max="24"
                  value={voltageRef}
                  onChange={(e) =>
                    onChangeVoltageRef(
                      Math.max(1.2, Number(e.target.value) || 3.3)
                    )
                  }
                  className="bench-input w-16 py-1 text-[11px] font-mono text-center"
                />
                <span className="font-mono text-slate-500">V</span>
              </label>

              <span className="text-[10px] font-mono text-slate-500">
                {boardProfile.adcResolutionBits}-bit ADC
              </span>

              <button
                type="button"
                onClick={onToggleRawLog}
                className={`bench-btn text-[11px] border ${
                  showRawLog
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                    : 'bg-bench-800 text-slate-300 border-bench-700 hover:bg-bench-700'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                {showRawLog ? 'Hide Raw Log' : `Show Raw Log (${rawLogs.length})`}
              </button>
            </div>

            {boardProfile.id !== 'other' && (
              <div className="lg:col-span-6">
                <input
                  type="text"
                  value={boardNotes}
                  onChange={(e) => onChangeBoardNotes(e.target.value)}
                  placeholder="Optional hardware/wiring note for this board (sent to Gemini AI)..."
                  className="bench-input w-full text-xs"
                />
              </div>
            )}
          </div>

          {/* Simulator / HIL Virtual Plant Fault Injection & Loop Toggles */}
          {(sourceMode === 'simulator' || (serialConnected && hilPlantEnabled)) && (
            <div className="rounded-lg bg-bench-950/90 border border-bench-800 p-3 flex flex-col gap-2.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-slate-300">
                <span className="font-semibold text-slate-200">
                  {serialConnected && hilPlantEnabled
                    ? 'Digital to Analog Plant Physics & Fault Injection'
                    : 'Simulator Physics & Fault Injection'}
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <label
                    className="inline-flex items-center gap-1.5 cursor-pointer"
                    title="When enabled, changing PID sliders directly steers the simulated robot or sensor"
                  >
                    <input
                      type="checkbox"
                      checked={simConfig.closedLoopFeedback}
                      onChange={(e) =>
                        onChangeSimConfig({
                          closedLoopFeedback: e.target.checked,
                        })
                      }
                      className="accent-emerald-400"
                    />
                    <span>Closed-Loop PID Feedback</span>
                  </label>

                  <label
                    className="inline-flex items-center gap-1.5 cursor-pointer"
                    title="Adds a continuous external push/drift to test how well your controller holds steady"
                  >
                    <input
                      type="checkbox"
                      checked={simConfig.disturbanceActive}
                      onChange={(e) =>
                        onChangeSimConfig({
                          disturbanceActive: e.target.checked,
                        })
                      }
                      className="accent-amber-400"
                    />
                    <span>External Load Disturbance</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label
                  className="flex flex-col gap-1"
                  title="How many sensor readings per second the simulator produces"
                >
                  <span className="flex justify-between text-slate-400">
                    <span>Sample Rate</span>
                    <span className="font-mono text-slate-200">
                      {simConfig.sampleRateHz} Hz
                    </span>
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={60}
                    step={5}
                    value={simConfig.sampleRateHz}
                    onChange={(e) =>
                      onChangeSimConfig({ sampleRateHz: Number(e.target.value) })
                    }
                  />
                </label>

                <label
                  className="flex flex-col gap-1"
                  title="Adds random electrical static to sensor readings"
                >
                  <span className="flex justify-between text-slate-400">
                    <span>Sensor Noise</span>
                    <span className="font-mono text-slate-200">
                      {Math.round(simConfig.noiseLevel * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={simConfig.noiseLevel}
                    onChange={(e) =>
                      onChangeSimConfig({ noiseLevel: Number(e.target.value) })
                    }
                  />
                </label>

                <label
                  className="flex flex-col gap-1"
                  title="Randomly drops telemetry packets to mimic bad cables or baud mismatches"
                >
                  <span className="flex justify-between text-slate-400">
                    <span>Packet Dropout</span>
                    <span className="font-mono text-rose-300">
                      {Math.round(simConfig.dropoutRate * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={0.25}
                    step={0.01}
                    value={simConfig.dropoutRate}
                    onChange={(e) =>
                      onChangeSimConfig({ dropoutRate: Number(e.target.value) })
                    }
                  />
                </label>

                <label
                  className="flex flex-col gap-1"
                  title="Injects sudden false spikes like ultrasonic multipath reflections"
                >
                  <span className="flex justify-between text-slate-400">
                    <span>Spike Glitches</span>
                    <span className="font-mono text-amber-300">
                      {Math.round(simConfig.glitchRate * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={0.15}
                    step={0.01}
                    value={simConfig.glitchRate}
                    onChange={(e) =>
                      onChangeSimConfig({ glitchRate: Number(e.target.value) })
                    }
                  />
                </label>
              </div>
            </div>
          )}

          {/* Universal Parser Quick Test Injector */}
          <div className="rounded-lg bg-bench-950/85 border border-bench-800 p-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[11px] font-medium text-slate-300">
                Test Universal Serial Parser (CSV / Whitespace / Key:Value / JSON)
              </span>
              <div className="flex flex-wrap gap-1">
                {SAMPLE_TEST_LINES.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => onInjectTestLine(sample.line)}
                    className="rounded bg-bench-800 hover:bg-bench-700 border border-bench-700 px-2 py-0.5 text-[10px] font-mono text-cyan-300 transition"
                  >
                    + {sample.label}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleInjectCustom} className="flex gap-1.5">
              <input
                type="text"
                value={customLineInput}
                onChange={(e) => setCustomLineInput(e.target.value)}
                placeholder={
                  serialConnected
                    ? 'Inject custom test line OR send command to port...'
                    : 'Paste any serial line (e.g. dist:28.4, temp:36.2, err:-9, pwm:165) and press Enter...'
                }
                className="bench-input flex-1 font-mono text-[11px]"
              />
              <button type="submit" className="bench-btn-secondary">
                Parse Line
              </button>
              {serialConnected && (
                <button
                  type="button"
                  onClick={() => {
                    if (customLineInput.trim()) {
                      onSendSerialCommand(customLineInput);
                      setCustomLineInput('');
                    }
                  }}
                  className="bench-btn-secondary text-emerald-300"
                  title="Transmit line over TX to connected microcontroller"
                >
                  <Send className="h-3 w-3" /> TX
                </button>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Live Raw Serial Log (when toggled on) */}
      {showRawLog && (
        <div className="rounded-lg border border-bench-700 bg-bench-950 p-2.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
            <span className="font-mono uppercase tracking-wider">
              Live Raw Serial Stream (latest 30 lines)
            </span>
            <span className="font-mono text-[10px]">
              Unrecognized lines never crash — universal parser extracts numbers automatically
            </span>
          </div>
          <div className="max-h-32 overflow-y-auto font-mono text-[11px] space-y-0.5">
            {rawLogs.length === 0 ? (
              <div className="text-slate-500">No raw lines captured yet.</div>
            ) : (
              rawLogs.slice(-30).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center gap-2 text-slate-300 hover:bg-bench-900/70 px-1 rounded"
                >
                  <span className="text-slate-500 shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString([], {
                      hour12: false,
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                  <span
                    className={`shrink-0 rounded px-1 text-[9px] uppercase ${
                      entry.parsedCount > 0
                        ? entry.triggeredFallback
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-700/50 text-slate-400'
                    }`}
                  >
                    {entry.parsedCount > 0
                      ? `${entry.format}:${entry.parsedCount}`
                      : 'text'}
                  </span>
                  <span className="truncate">{entry.line}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
};
