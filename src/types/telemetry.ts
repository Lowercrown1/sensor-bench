export type BoardProfileId = 'arduino-nano' | 'esp32' | 'other';

export interface ChannelPreset {
  id: string;
  key: string;
  label: string;
  unit: string;
  minHint?: number;
  maxHint?: number;
}

export interface BoardProfile {
  id: BoardProfileId;
  name: string;
  shortLabel: string;
  voltageRef: number;
  adcResolutionBits: number;
  defaultBaudRate: number;
  description: string;
  usesUniversalParser: boolean;
  presetChannels: ChannelPreset[];
}

export interface ChannelDefinition {
  id: string;
  key: string;
  label: string;
  unit: string;
  color: string;
  visible: boolean;
  minHint?: number;
  maxHint?: number;
  autoCreated?: boolean;
}

export type ParsedLineFormat =
  | 'csv'
  | 'whitespace'
  | 'kv'
  | 'json'
  | 'mixed'
  | 'simulator';

export interface TelemetryFrame {
  timestamp: number;
  seq: number;
  values: Record<string, number>;
  rawLine?: string;
  source: 'serial' | 'simulator';
  parserFormat?: ParsedLineFormat;
  droppedBefore?: boolean;
}

export interface ChannelStats {
  channelId: string;
  current: number;
  min: number;
  max: number;
  mean: number;
  jitter: number;
  sampleCount: number;
}

export interface StreamHealthStats {
  sampleRateHz: number;
  totalFrames: number;
  droppedFrames: number;
  dropoutPercent: number;
  avgInterFrameMs: number;
  jitterMs: number;
  parserMode: 'board-preset' | 'universal-fallback';
  lastDetectedFormat: string;
}

export type SimulatorPresetId = 'line-array' | 'sonar-obstacle' | 'imu-tilt';

export interface SimulatorConfig {
  preset: SimulatorPresetId;
  sampleRateHz: number;
  noiseLevel: number;
  dropoutRate: number;
  glitchRate: number;
  disturbanceActive: boolean;
  closedLoopFeedback: boolean;
}

export type ControlMode = 'pid' | 'threshold';

export interface ControlLoopConfig {
  mode: ControlMode;
  targetChannelId: string;
  setpoint: number;
  kp: number;
  ki: number;
  kd: number;
  thresholdHigh: number;
  thresholdLow: number;
  outputMin: number;
  outputMax: number;
  antiWindup: boolean;
  derivativeFilterAlpha: number;
}

export interface ControlLoopSample {
  timestamp: number;
  setpoint: number;
  processVariable: number;
  error: number;
  pTerm: number;
  iTerm: number;
  dTerm: number;
  output: number;
  saturated: boolean;
}

export type StabilityStatus =
  | 'stable'
  | 'underdamped'
  | 'oscillating'
  | 'saturated'
  | 'idle';

export interface ControlStabilityMetrics {
  overshootPercent: number;
  settlingTimeSec: number | null;
  steadyStateError: number;
  oscillationIndex: number;
  saturationPercent: number;
  stabilityStatus: StabilityStatus;
}

export type DiagnosticCategory =
  | 'wiring'
  | 'power'
  | 'noise'
  | 'tuning'
  | 'firmware'
  | 'sensor'
  | 'protocol';

export interface DiagnosticRootCause {
  title: string;
  category: DiagnosticCategory;
  confidence: number;
  evidence: string;
}

export interface DiagnosticActionStep {
  priority: 'high' | 'medium' | 'low';
  type: 'tuning' | 'wiring' | 'firmware' | 'hardware';
  title: string;
  details: string;
}

export interface SuggestedPidPatch {
  kp?: number;
  ki?: number;
  kd?: number;
  rationale: string;
}

export interface GeminiDiagnosticReport {
  generatedAt: string;
  model: string;
  source: 'gemini' | 'local-fallback';
  overallHealth: 'healthy' | 'warning' | 'critical';
  summary: string;
  rootCauses: DiagnosticRootCause[];
  actionSteps: DiagnosticActionStep[];
  suggestedPid?: SuggestedPidPatch;
  boardSpecificNotes: string;
}

export interface SavedBenchRun {
  id: string;
  name: string;
  createdAt: string;
  boardProfileId: BoardProfileId;
  boardNotes: string;
  baudRate: number;
  voltageRef: number;
  simulatorPreset?: SimulatorPresetId;
  channels: ChannelDefinition[];
  controlConfig: ControlLoopConfig;
  channelStats: Record<string, ChannelStats>;
  streamHealth: StreamHealthStats;
  stabilityMetrics: ControlStabilityMetrics;
  recentFrames: TelemetryFrame[];
  latestDiagnosis?: GeminiDiagnosticReport | null;
  storageBackend: 'firebase' | 'local';
}

export interface SerialRawLogEntry {
  id: number;
  timestamp: number;
  line: string;
  parsedCount: number;
  format: string;
  triggeredFallback: boolean;
}

export interface ChallengeExtensionContext {
  boardProfile: BoardProfile;
  boardNotes: string;
  sourceMode: 'simulator' | 'serial';
  isStreaming: boolean;
  channels: ChannelDefinition[];
  latestFrame: TelemetryFrame | null;
  frames: TelemetryFrame[];
  channelStats: Record<string, ChannelStats>;
  streamHealth: StreamHealthStats;
  controlConfig: ControlLoopConfig;
  latestControlSample: ControlLoopSample | null;
  stabilityMetrics: ControlStabilityMetrics;
  latestDiagnosis: GeminiDiagnosticReport | null;
  injectControlPatch: (patch: Partial<ControlLoopConfig>) => void;
  injectRawLine: (line: string) => void;
}

export const CHANNEL_PALETTE = [
  '#22d3ee', // cyan-400
  '#f59e0b', // amber-500
  '#34d399', // emerald-400
  '#a78bfa', // violet-400
  '#fb7185', // rose-400
  '#38bdf8', // sky-400
  '#facc15', // yellow-400
  '#f472b6', // pink-400
];

export const BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

export const BOARD_PROFILES: Record<BoardProfileId, BoardProfile> = {
  'arduino-nano': {
    id: 'arduino-nano',
    name: 'Arduino Nano (5V)',
    shortLabel: 'Arduino Nano',
    voltageRef: 5.0,
    adcResolutionBits: 10,
    defaultBaudRate: 9600,
    description:
      'ATmega328P · 5V logic, 10-bit ADC (0–1023), classic 9600/115200 baud UART telemetry.',
    usesUniversalParser: false,
    presetChannels: [
      { id: 'ch1', key: 'ch1', label: 'A0 Sensor', unit: 'raw', minHint: 0, maxHint: 1023 },
      { id: 'ch2', key: 'ch2', label: 'A1 Sensor', unit: 'raw', minHint: 0, maxHint: 1023 },
      { id: 'ch3', key: 'ch3', label: 'A2 Sensor', unit: 'raw', minHint: 0, maxHint: 1023 },
      { id: 'ch4', key: 'ch4', label: 'Bus Voltage', unit: 'V', minHint: 0, maxHint: 5.5 },
    ],
  },
  esp32: {
    id: 'esp32',
    name: 'ESP32 (3.3V)',
    shortLabel: 'ESP32',
    voltageRef: 3.3,
    adcResolutionBits: 12,
    defaultBaudRate: 115200,
    description:
      'Dual-core Xtensa · 3.3V logic, 12-bit ADC (0–4095), high-speed 115200+ baud streaming.',
    usesUniversalParser: false,
    presetChannels: [
      { id: 'ch1', key: 'ch1', label: 'GPIO34 ADC', unit: 'mV', minHint: 0, maxHint: 3300 },
      { id: 'ch2', key: 'ch2', label: 'GPIO35 ADC', unit: 'mV', minHint: 0, maxHint: 3300 },
      { id: 'ch3', key: 'ch3', label: 'IMU Pitch', unit: 'deg', minHint: -45, maxHint: 45 },
      { id: 'ch4', key: 'ch4', label: 'Motor PWM', unit: '%', minHint: -100, maxHint: 100 },
    ],
  },
  other: {
    id: 'other',
    name: 'Other (Generic / Custom)',
    shortLabel: 'Other / Custom',
    voltageRef: 3.3,
    adcResolutionBits: 12,
    defaultBaudRate: 115200,
    description:
      'Universal fallback mode · Auto-parses CSV, whitespace, JSON, or key:value serial streams with auto-channel discovery and auto-scaling.',
    usesUniversalParser: true,
    presetChannels: [
      { id: 'ch1', key: 'ch1', label: 'CH1', unit: 'u' },
      { id: 'ch2', key: 'ch2', label: 'CH2', unit: 'u' },
    ],
  },
};

export function createChannelsFromPresets(presets: ChannelPreset[]): ChannelDefinition[] {
  return presets.map((preset, idx) => ({
    id: preset.id,
    key: preset.key,
    label: preset.label,
    unit: preset.unit,
    color: CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
    visible: true,
    minHint: preset.minHint,
    maxHint: preset.maxHint,
    autoCreated: false,
  }));
}
