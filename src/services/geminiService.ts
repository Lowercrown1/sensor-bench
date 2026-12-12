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

  if (input.stabilityMetrics.stabilityStatus === 'oscillating') {
    rootCauses.push({
      title: 'Control loop oscillation / insufficient damping',
      category: 'tuning',
      confidence: 88,
      evidence: `Oscillation index is ${input.stabilityMetrics.oscillationIndex}/100 with ${input.stabilityMetrics.overshootPercent}% overshoot at Kp=${kp}, Ki=${ki}, Kd=${kd}.`,
    });
    kp = round2(Math.max(0.1, kp * 0.72));
    kd = round2(kd * 1.25 + 0.1);
    pidChanged = true;
    actionSteps.push({
      priority: 'high',
      type: 'tuning',
      title: 'Reduce Kp and add derivative damping',
      details: `Lower Kp toward ${kp} and increase Kd toward ${kd} while keeping derivative low-pass filter enabled to avoid amplifying sensor noise.`,
    });
  } else if (input.stabilityMetrics.stabilityStatus === 'saturated') {
    rootCauses.push({
      title: 'Actuator saturation & potential integral windup',
      category: 'tuning',
      confidence: 85,
      evidence: `Controller output is clamped at limits for ${input.stabilityMetrics.saturationPercent}% of the window.`,
    });
    ki = round2(Math.max(0, ki * 0.6));
    kp = round2(Math.max(0.1, kp * 0.8));
    pidChanged = true;
    actionSteps.push({
      priority: 'high',
      type: 'tuning',
      title: 'Enable anti-windup and trim aggressive gains',
      details:
        'Verify anti-windup clamping is enabled, reduce Ki to prevent windup during saturation, and confirm actuator power rail is not sagging.',
    });
  } else if (Math.abs(input.stabilityMetrics.steadyStateError) > 3.5) {
    rootCauses.push({
      title: 'Persistent steady-state tracking error',
      category: 'tuning',
      confidence: 76,
      evidence: `Steady-state error averages ${input.stabilityMetrics.steadyStateError} on ${targetChannel?.label ?? 'target channel'}.`,
    });
    ki = round2(ki + 0.18);
    pidChanged = true;
    actionSteps.push({
      priority: 'medium',
      type: 'tuning',
      title: 'Increase integral gain (Ki) slightly',
      details: `Raise Ki toward ${ki} to eliminate constant load offset without triggering overshoot.`,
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
