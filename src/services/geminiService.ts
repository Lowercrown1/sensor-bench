import { GoogleGenAI, Type, type Schema } from '@google/genai';
import type {
  BoardProfile,
  ChannelDefinition,
  ChannelStats,
  ControlLoopConfig,
  ControlStabilityMetrics,
  GeminiDiagnosticReport,
  SerialRawLogEntry,
  StreamHealthStats,
} from '../types/telemetry';

export interface DiagnosticPhotoAttachment {
  name: string;
  mimeType: string;
  base64Data: string; // Raw base64 without data:...;base64, prefix
  previewUrl: string;
}

export interface DiagnoseInput {
  apiKeyOverride?: string;
  boardProfile: BoardProfile;
  boardNotes: string;
  baudRate: number;
  voltageRef: number;
  sourceMode: 'simulator' | 'serial';
  channels: ChannelDefinition[];
  channelStats: Record<string, ChannelStats>;
  streamHealth: StreamHealthStats;
  controlConfig: ControlLoopConfig;
  stabilityMetrics: ControlStabilityMetrics;
  recentRawLines: SerialRawLogEntry[];
  userSymptomNote?: string;
  photo?: DiagnosticPhotoAttachment | null;
}

const GEMINI_MODEL = 'gemini-3.5-flash-lite';

const diagnosticResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    overallHealth: {
      type: Type.STRING,
      enum: ['healthy', 'warning', 'critical'],
      description: 'Overall health assessment of the sensor & control bench.',
    },
    summary: {
      type: Type.STRING,
      description:
        'Concise 2-3 sentence engineering summary of telemetry behavior, noise, control stability, and any visual wiring cues.',
    },
    boardSpecificNotes: {
      type: Type.STRING,
      description:
        'Board-specific electrical, ADC, logic-level, or serial notes tailored to the selected board profile or custom Other board note.',
    },
    rootCauses: {
      type: Type.ARRAY,
      description: 'Ranked list of 1 to 4 likely root causes.',
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          category: {
            type: Type.STRING,
            enum: [
              'wiring',
              'power',
              'noise',
              'tuning',
              'firmware',
              'sensor',
              'protocol',
            ],
          },
          confidence: {
            type: Type.NUMBER,
            description: 'Confidence score from 0 to 100.',
          },
          evidence: {
            type: Type.STRING,
            description:
              'Specific telemetry stats, control metrics, raw line patterns, or photo observations supporting this cause.',
          },
        },
        required: ['title', 'category', 'confidence', 'evidence'],
      },
    },
    actionSteps: {
      type: Type.ARRAY,
      description: 'Concrete, ordered hardware, wiring, firmware, or PID tuning actions.',
      items: {
        type: Type.OBJECT,
        properties: {
          priority: {
            type: Type.STRING,
            enum: ['high', 'medium', 'low'],
          },
          type: {
            type: Type.STRING,
            enum: ['tuning', 'wiring', 'firmware', 'hardware'],
          },
          title: { type: Type.STRING },
          details: { type: Type.STRING },
        },
        required: ['priority', 'type', 'title', 'details'],
      },
    },
    suggestedPid: {
      type: Type.OBJECT,
      description: 'Suggested PID parameter adjustments when mode is pid.',
      properties: {
        kp: { type: Type.NUMBER },
        ki: { type: Type.NUMBER },
        kd: { type: Type.NUMBER },
        rationale: { type: Type.STRING },
      },
      required: ['rationale'],
    },
  },
  required: [
    'overallHealth',
    'summary',
    'boardSpecificNotes',
    'rootCauses',
    'actionSteps',
  ],
};

export function resolveGeminiApiKey(override?: string): string {
  const trimmedOverride = override?.trim();
  if (trimmedOverride) return trimmedOverride;
  const envKey = import.meta.env.VITE_GEMINI_API_KEY as string | undefined;
  return envKey?.trim() ?? '';
}

export async function diagnoseWithGemini(
  input: DiagnoseInput
): Promise<GeminiDiagnosticReport> {
  const apiKey = resolveGeminiApiKey(input.apiKeyOverride);
  if (!apiKey) {
    throw new Error(
      'Missing Gemini API key. Add VITE_GEMINI_API_KEY to .env or enter a session key in the Diagnostics panel.'
    );
  }

  const ai = new GoogleGenAI({ apiKey });

  const telemetrySummary = buildTelemetryPromptPayload(input);
  const systemPrompt = [
    'You are an expert embedded systems, mechatronics, and control-systems engineer inside SensorBench Studio.',
    'Analyze the live multi-sensor telemetry summary, board profile (including any custom "Other" board notes), raw serial lines, PID/control-loop stability metrics, and optional wiring/setup photo.',
    'Identify root causes (e.g., floating ground/ADC noise, 5V vs 3.3V mismatch, baud/packet dropout, derivative kick, integral windup, excessive Kp oscillation, ultrasonic multipath glitches, loose breadboard jumpers).',
    'Return concrete, actionable hardware, wiring, firmware, and PID tuning steps grounded strictly in the provided measurements and photo.',
    'PID TUNING CALIBRATION: When controlLoop.config.mode is "pid", ALWAYS return concrete numeric suggestedPid { kp, ki, kd, rationale } calibrated to this second-order bench controller (actuator clamp typically -100..+100 at ~25 Hz).',
    'If oscillationIndex >= 35 or stabilityStatus is "oscillating" or "underdamped" with high Kp (> 4) and low Kd (< 0.4), reduce Kp decisively into the well-damped range (typically 1.6 to 3.0), keep moderate Ki (0.3 to 0.7) to eliminate steady-state load bias, and raise Kd meaningfully (0.9 to 1.6) to provide strong derivative braking.',
    'If stabilityStatus is "saturated", reduce Kp toward 1.8–2.5, trim Ki toward 0.25–0.5, and set Kd around 0.9–1.3.',
    'If steady-state error persists without oscillation, adjust Ki into 0.4–0.9 while keeping Kd >= 0.8.',
  ].join(' ');

  const parts: Array<
    | { text: string }
    | { inlineData: { data: string; mimeType: string } }
  > = [
    { text: `${systemPrompt}\n\n${telemetrySummary}` },
  ];

  if (input.photo?.base64Data) {
    parts.push({
      inlineData: {
        data: input.photo.base64Data,
        mimeType: input.photo.mimeType || 'image/jpeg',
      },
    });
  }

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: [{ role: 'user', parts }],
    config: {
      responseMimeType: 'application/json',
      responseSchema: diagnosticResponseSchema,
      temperature: 0.25,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error('Gemini returned an empty response.');
  }

  const parsed = JSON.parse(text) as Omit<
    GeminiDiagnosticReport,
    'generatedAt' | 'model' | 'source'
  >;

  return {
    generatedAt: new Date().toISOString(),
    model: GEMINI_MODEL,
    source: 'gemini',
    overallHealth: parsed.overallHealth ?? 'warning',
    summary: parsed.summary ?? 'Diagnostic analysis completed.',
    boardSpecificNotes: parsed.boardSpecificNotes ?? '',
    rootCauses: Array.isArray(parsed.rootCauses) ? parsed.rootCauses : [],
    actionSteps: Array.isArray(parsed.actionSteps) ? parsed.actionSteps : [],
    suggestedPid: parsed.suggestedPid,
  };
}

/**
 * Deterministic local heuristic diagnostic engine so users can still inspect
 * structured telemetry health even when offline or without an API key.
 */
export function runLocalHeuristicDiagnosis(
  input: DiagnoseInput
): GeminiDiagnosticReport {
  const rootCauses: GeminiDiagnosticReport['rootCauses'] = [];
  const actionSteps: GeminiDiagnosticReport['actionSteps'] = [];

  const targetChannel = input.channels.find(
    (c) => c.id === input.controlConfig.targetChannelId
  );
  const targetStats = targetChannel
    ? input.channelStats[targetChannel.id]
    : undefined;

  let kp = input.controlConfig.kp;
  let ki = input.controlConfig.ki;
  let kd = input.controlConfig.kd;
  let pidChanged = false;

  if (input.streamHealth.dropoutPercent > 3) {
    rootCauses.push({
      title: 'Serial packet dropouts & uneven frame timing',
      category: 'protocol',
      confidence: Math.min(92, Math.round(62 + input.streamHealth.dropoutPercent * 2.5)),
      evidence: `Observed ${input.streamHealth.dropoutPercent}% packet dropout and ${input.streamHealth.jitterMs} ms timing jitter at ${input.baudRate} baud.`,
    });
    actionSteps.push({
      priority: 'high',
      type: 'firmware',
      title: 'Stabilize serial TX cadence and check baud/USB cable',
      details:
        'Use a fixed non-blocking millis()/micros() loop rather than delay(), avoid Serial.print() inside ISRs, and verify baud rate matches firmware.',
    });
  }

  if (
    input.stabilityMetrics.stabilityStatus === 'oscillating' ||
    input.stabilityMetrics.oscillationIndex >= 40
  ) {
    rootCauses.push({
      title: 'Control loop oscillation / insufficient damping',
      category: 'tuning',
      confidence: 89,
      evidence: `Oscillation index is ${input.stabilityMetrics.oscillationIndex}/100 with ${input.stabilityMetrics.overshootPercent}% overshoot at Kp=${kp}, Ki=${ki}, Kd=${kd}.`,
    });
    kp = round2(Math.min(Math.max(1.4, kp * 0.3), 2.4));
    ki = round2(Math.min(Math.max(0.35, ki * 0.8), 0.65));
    kd = round2(Math.min(Math.max(1.05, kd * 3 + 0.95), 1.8));
    pidChanged = true;
    actionSteps.push({
      priority: 'high',
      type: 'tuning',
      title: 'Reduce Kp decisively and add derivative braking (Kd)',
      details: `Drop Kp from ${input.controlConfig.kp} to ${kp}, set Ki to ${ki} for steady drift cancellation, and raise Kd to ${kd} to damp overshoot cleanly.`,
    });
  } else if (input.stabilityMetrics.stabilityStatus === 'saturated') {
    rootCauses.push({
      title: 'Actuator saturation & potential integral windup',
      category: 'tuning',
      confidence: 86,
      evidence: `Controller output is clamped at limits for ${input.stabilityMetrics.saturationPercent}% of the recent window.`,
    });
    kp = round2(Math.min(Math.max(1.5, kp * 0.45), 2.2));
    ki = round2(Math.min(Math.max(0.25, ki * 0.55), 0.5));
    kd = round2(Math.min(Math.max(0.95, kd + 0.45), 1.6));
    pidChanged = true;
    actionSteps.push({
      priority: 'high',
      type: 'tuning',
      title: 'Trim aggressive gains and enable anti-windup',
      details: `Lower Kp to ${kp}, trim Ki to ${ki}, and add braking (Kd=${kd}) so output stays inside linear actuator limits.`,
    });
  } else if (input.stabilityMetrics.stabilityStatus === 'underdamped') {
    rootCauses.push({
      title: 'Underdamped response / slow settling',
      category: 'tuning',
      confidence: 80,
      evidence: `Overshoot is ${input.stabilityMetrics.overshootPercent}% with steady-state error ${input.stabilityMetrics.steadyStateError}.`,
    });
    kp = round2(Math.min(Math.max(1.6, kp * 0.65), 2.6));
    ki = round2(Math.min(Math.max(0.4, ki), 0.7));
    kd = round2(Math.min(Math.max(1.0, kd + 0.4), 1.6));
    pidChanged = true;
    actionSteps.push({
      priority: 'medium',
      type: 'tuning',
      title: 'Increase derivative damping (Kd) and moderate Kp',
      details: `Adjust gains to Kp=${kp}, Ki=${ki}, Kd=${kd} to eliminate overshoot and settle faster.`,
    });
  } else if (Math.abs(input.stabilityMetrics.steadyStateError) > 2.5) {
    rootCauses.push({
      title: 'Persistent steady-state tracking error',
      category: 'tuning',
      confidence: 78,
      evidence: `Steady-state error averages ${input.stabilityMetrics.steadyStateError} on ${targetChannel?.label ?? 'target channel'}.`,
    });
    kp = round2(Math.max(kp, 2.0));
    ki = round2(Math.min(Math.max(ki + 0.35, 0.55), 1.4));
    kd = round2(Math.max(kd, 0.95));
    pidChanged = true;
    actionSteps.push({
      priority: 'medium',
      type: 'tuning',
      title: 'Increase Steady Drift Fix (Ki) with balanced damping',
      details: `Raise Ki toward ${ki} (with Kp=${kp}, Kd=${kd}) to eliminate the constant offset without causing wobble.`,
    });
  }

  if (targetStats && targetStats.jitter > Math.max(2.5, Math.abs(targetStats.max - targetStats.min) * 0.08)) {
    rootCauses.push({
      title: 'Elevated high-frequency sensor noise / jitter',
      category: 'noise',
      confidence: 81,
      evidence: `${targetChannel?.label ?? 'Target channel'} shows RMS sample-to-sample jitter of ${targetStats.jitter} ${targetChannel?.unit ?? ''}.`,
    });
    actionSteps.push({
      priority: 'medium',
      type: 'wiring',
      title: 'Add decoupling capacitor & common star ground',
      details:
        'Place a 0.1 µF ceramic + 10 µF electrolytic capacitor near sensor Vcc/GND, separate motor power ground from analog sensor ground, and apply an EMA or median filter.',
    });
  }

  if (rootCauses.length === 0) {
    rootCauses.push({
      title: 'Nominal telemetry and stable loop tracking',
      category: 'sensor',
      confidence: 84,
      evidence: `Stream rate ${input.streamHealth.sampleRateHz} Hz with ${input.streamHealth.dropoutPercent}% dropout and ${input.stabilityMetrics.stabilityStatus} control state.`,
    });
    actionSteps.push({
      priority: 'low',
      type: 'tuning',
      title: 'Stress-test with a step disturbance',
      details:
        'Trigger a step bump or enable disturbance injection to confirm overshoot stays under 15% and settling time meets your mechanical margin.',
    });
  }

  const overallHealth: GeminiDiagnosticReport['overallHealth'] =
    input.stabilityMetrics.stabilityStatus === 'oscillating' ||
    input.stabilityMetrics.stabilityStatus === 'saturated' ||
    input.streamHealth.dropoutPercent > 10
      ? 'critical'
      : rootCauses.some((r) => r.category !== 'sensor')
        ? 'warning'
        : 'healthy';

  const boardSpecificNotes =
    input.boardProfile.id === 'arduino-nano'
      ? `Arduino Nano (5V, 10-bit ADC): Confirm 3.3V sensors have level shifting on TX/RX and analog inputs stay within 0–${input.voltageRef}V.`
      : input.boardProfile.id === 'esp32'
        ? `ESP32 (3.3V, 12-bit ADC): Avoid feeding >3.3V into GPIO pins; use ADC1 pins (GPIO32–39) if Wi-Fi is active and add a 100 nF cap on ADC inputs.`
        : `Custom/Other board (${input.voltageRef}V ref, Universal Parser active): ${input.boardNotes || 'No custom board notes entered — add MCU/sensor wiring details for deeper Gemini context.'}`;

  return {
    generatedAt: new Date().toISOString(),
    model: 'local-heuristic-v1 (offline fallback)',
    source: 'local-fallback',
    overallHealth,
    summary: `Local heuristic inspection evaluated ${input.channels.length} channels at ${input.streamHealth.sampleRateHz} Hz. Control loop is currently "${input.stabilityMetrics.stabilityStatus}" with ${input.stabilityMetrics.overshootPercent}% overshoot and ${input.streamHealth.dropoutPercent}% stream dropout.${input.photo ? ' (Note: Connect a Gemini API key to visually analyze the uploaded wiring photo.)' : ''}`,
    boardSpecificNotes,
    rootCauses,
    actionSteps,
    suggestedPid:
      input.controlConfig.mode === 'pid' && pidChanged
        ? {
            kp,
            ki,
            kd,
            rationale:
              'Adjusted gains locally based on oscillation index, actuator saturation, and steady-state error.',
          }
        : undefined,
  };
}

function buildTelemetryPromptPayload(input: DiagnoseInput): string {
  const channelSummaries = input.channels.map((ch) => {
    const s = input.channelStats[ch.id];
    return {
      id: ch.id,
      label: ch.label,
      unit: ch.unit,
      visible: ch.visible,
      autoCreated: Boolean(ch.autoCreated),
      stats: s ?? null,
    };
  });

  const payload = {
    board: {
      id: input.boardProfile.id,
      name: input.boardProfile.name,
      voltageRef: input.voltageRef,
      adcResolutionBits: input.boardProfile.adcResolutionBits,
      baudRate: input.baudRate,
      customBoardNotes: input.boardNotes || null,
    },
    sourceMode: input.sourceMode,
    streamHealth: input.streamHealth,
    channels: channelSummaries,
    controlLoop: {
      config: input.controlConfig,
      stabilityMetrics: input.stabilityMetrics,
    },
    recentRawLines: input.recentRawLines.slice(-8).map((l) => l.line),
    userSymptomNote: input.userSymptomNote?.trim() || null,
    photoAttached: Boolean(input.photo),
  };

  return `TELEMETRY SNAPSHOT JSON:\n${JSON.stringify(payload, null, 2)}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
