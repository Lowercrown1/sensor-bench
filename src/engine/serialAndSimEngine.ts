import {
  CHANNEL_PALETTE,
  type BoardProfile,
  type ChannelDefinition,
  type ChannelStats,
  type ParsedLineFormat,
  type SimulatorConfig,
  type SimulatorPresetId,
  type StreamHealthStats,
  type TelemetryFrame,
} from '../types/telemetry';

// Minimal Web Serial API ambient types so strict TS builds cleanly across all environments
export interface WebSerialPort {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort: (options?: { filters?: unknown[] }) => Promise<WebSerialPort>;
    getPorts: () => Promise<WebSerialPort[]>;
  };
}

export interface ParsedSerialResult {
  values: Record<string, number>;
  discoveredKeys: Array<{ key: string; label: string; unit?: string }>;
  format: ParsedLineFormat;
  triggeredUniversalFallback: boolean;
  valid: boolean;
}

export function isWebSerialSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as NavigatorWithSerial).serial);
}

/**
 * Universal line parser for SensorBench Studio.
 * Handles JSON, key:value / key=value, CSV, whitespace-separated numbers,
 * and messy debug lines containing embedded numbers — never throws.
 */
export function parseSerialLine(
  rawLine: string,
  existingChannels: ChannelDefinition[],
  boardProfile: BoardProfile
): ParsedSerialResult {
  const trimmed = rawLine
    .replace(/[\x00-\x08\x0B-\x1F\x7F\uFFFD]+/g, '')
    .trim();
  if (!trimmed) {
    return {
      values: {},
      discoveredKeys: [],
      format: 'mixed',
      triggeredUniversalFallback: boardProfile.usesUniversalParser,
      valid: false,
    };
  }

  // 1. JSON object line: {"a0": 512, "pitch": -2.4}
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const values: Record<string, number> = {};
        const discoveredKeys: Array<{ key: string; label: string }> = [];
        for (const [rawKey, rawVal] of Object.entries(obj)) {
          const num =
            typeof rawVal === 'number'
              ? rawVal
              : typeof rawVal === 'string'
                ? Number(rawVal)
                : NaN;
          if (Number.isFinite(num)) {
            const key = normalizeChannelKey(rawKey);
            values[key] = num;
            discoveredKeys.push({ key, label: formatChannelLabel(rawKey) });
          }
        }
        if (discoveredKeys.length > 0) {
          const matchesPreset = discoveredKeys.every((dk) =>
            existingChannels.some((c) => c.key === dk.key || c.id === dk.key)
          );
          return {
            values,
            discoveredKeys,
            format: 'json',
            triggeredUniversalFallback:
              boardProfile.usesUniversalParser || !matchesPreset,
            valid: true,
          };
        }
      }
    } catch {
      // Fall through to universal regex parsing without throwing
    }
  }

  // 2. Key:Value or Key=Value pairs: e.g. "pitch:12.4 roll:-3.1 vbat=4.95V"
  const kvRegex =
    /([A-Za-z_][A-Za-z0-9_.-]{0,24})\s*[:=]\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)([A-Za-z%°/]{0,6})?/g;
  const kvMatches = Array.from(trimmed.matchAll(kvRegex));
  if (kvMatches.length > 0) {
    const values: Record<string, number> = {};
    const discoveredKeys: Array<{ key: string; label: string; unit?: string }> =
      [];
    for (const match of kvMatches) {
      const rawKey = match[1];
      const num = Number(match[2]);
      const unitHint = match[3] || undefined;
      if (Number.isFinite(num)) {
        const key = normalizeChannelKey(rawKey);
        values[key] = num;
        discoveredKeys.push({
          key,
          label: formatChannelLabel(rawKey),
          unit: unitHint,
        });
      }
    }
    if (discoveredKeys.length > 0) {
      const matchesExisting = discoveredKeys.every((dk) =>
        existingChannels.some((c) => c.key === dk.key || c.id === dk.key)
      );
      return {
        values,
        discoveredKeys,
        format: 'kv',
        triggeredUniversalFallback:
          boardProfile.usesUniversalParser || !matchesExisting,
        valid: true,
      };
    }
  }

  // 3. Pure CSV numeric line: e.g. "512, 480, 120.5, 4.95"
  if (trimmed.includes(',') || trimmed.includes(';')) {
    const tokens = trimmed.split(/[,;]+/).map((t) => t.trim()).filter(Boolean);
    const parsedNums = tokens.map((t) => Number(t));
    if (parsedNums.length > 0 && parsedNums.every((n) => Number.isFinite(n))) {
      return mapPositionalNumbers(
        parsedNums,
        existingChannels,
        boardProfile,
        'csv'
      );
    }
  }

  // 4. Pure whitespace/tab-separated numeric line: e.g. "512 480 120.5"
  const wsTokens = trimmed.split(/\s+/).filter(Boolean);
  const wsNums = wsTokens.map((t) => Number(t));
  if (wsNums.length > 0 && wsNums.every((n) => Number.isFinite(n))) {
    return mapPositionalNumbers(
      wsNums,
      existingChannels,
      boardProfile,
      'whitespace'
    );
  }

  // 5. Universal mixed/fallback numeric extraction: pull all finite numbers from arbitrary text
  // Ignore common ESP32/bootloader banner noise unless it has clear delimited telemetry
  const cleanedForFallback = trimmed.replace(/^\[[^\]]+\]\s*/, '');
  const numericMatches = cleanedForFallback.match(
    /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
  );
  if (numericMatches && numericMatches.length > 0) {
    // Guard against obvious boot banners like "ets Jul 29 2019 12:21:46"
    const isLikelyBootBanner =
      /\b(ets|rst:|boot:|clk_drv|load:|entry|ESP-ROM)\b/i.test(trimmed);
    if (!isLikelyBootBanner) {
      const nums = numericMatches
        .map((m) => Number(m))
        .filter((n) => Number.isFinite(n))
        .slice(0, 12);
      if (nums.length > 0) {
        const mapped = mapPositionalNumbers(
          nums,
          existingChannels,
          boardProfile,
          'mixed'
        );
        return {
          ...mapped,
          triggeredUniversalFallback: true,
        };
      }
    }
  }

  return {
    values: {},
    discoveredKeys: [],
    format: 'mixed',
    triggeredUniversalFallback: true,
    valid: false,
  };
}

function mapPositionalNumbers(
  nums: number[],
  existingChannels: ChannelDefinition[],
  boardProfile: BoardProfile,
  format: 'csv' | 'whitespace' | 'mixed'
): ParsedSerialResult {
  const values: Record<string, number> = {};
  const discoveredKeys: Array<{ key: string; label: string }> = [];

  const matchesPresetCount =
    !boardProfile.usesUniversalParser &&
    nums.length <= Math.max(existingChannels.length, boardProfile.presetChannels.length);

  nums.forEach((num, idx) => {
    const existing = existingChannels[idx];
    const key = existing ? existing.key : `ch${idx + 1}`;
    const label = existing ? existing.label : `CH${idx + 1}`;
    values[key] = num;
    discoveredKeys.push({ key, label });
  });

  return {
    values,
    discoveredKeys,
    format,
    triggeredUniversalFallback:
      boardProfile.usesUniversalParser ||
      !matchesPresetCount ||
      format === 'mixed',
    valid: true,
  };
}

export function mergeDiscoveredChannels(
  current: ChannelDefinition[],
  discovered: Array<{ key: string; label: string; unit?: string }>,
  replaceUnusedPresets = false
): ChannelDefinition[] {
  let changed = false;
  const next = replaceUnusedPresets ? [] : [...current];
  if (replaceUnusedPresets && current.length > 0) {
    changed = true;
  }

  for (const item of discovered) {
    const exists = next.some((c) => c.key === item.key || c.id === item.key);
    if (!exists) {
      changed = true;
      const idx = next.length;
      next.push({
        id: item.key,
        key: item.key,
        label: item.label || `CH${idx + 1}`,
        unit: item.unit || 'u',
        color: CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
        visible: true,
        autoCreated: true,
      });
    }
  }

  return changed ? next : current;
}

function normalizeChannelKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'ch';
}

function formatChannelLabel(raw: string): string {
  if (/^ch\d+$/i.test(raw)) return raw.toUpperCase();
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/**
 * Web Serial connection manager for Chromium browsers.
 */
export class WebSerialManager {
  private port: WebSerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private keepReading = false;
  private syncedFirstNewline = false;
  private lineBuffer = '';
  private decoder = new TextDecoder();

  public isConnected(): boolean {
    return this.port !== null;
  }

  public getPortLabel(): string {
    if (!this.port) return 'Disconnected';
    const info = this.port.getInfo?.();
    if (info?.usbVendorId) {
      const vid = info.usbVendorId.toString(16).padStart(4, '0').toUpperCase();
      const pid = (info.usbProductId ?? 0)
        .toString(16)
        .padStart(4, '0')
        .toUpperCase();
      return `USB Serial (${vid}:${pid})`;
    }
    return 'Serial Port Connected';
  }

  public async connect(
    baudRate: number,
    callbacks: {
      onLine: (line: string) => void;
      onDisconnect: () => void;
      onError: (message: string) => void;
    }
  ): Promise<void> {
    if (!isWebSerialSupported()) {
      callbacks.onError(
        'Web Serial API is not available in this browser. Use Chrome, Edge, or Opera — or switch to the Built-In Simulator.'
      );
      return;
    }

    await this.disconnect();

    try {
      const nav = navigator as NavigatorWithSerial;
      const port = await nav.serial!.requestPort();
      await port.open({ baudRate });
      this.port = port;
      this.keepReading = true;
      this.syncedFirstNewline = false;
      this.lineBuffer = '';

      void this.readLoop(callbacks);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to open serial port.';
      if (!/No port selected/i.test(message)) {
        callbacks.onError(message);
      }
      this.port = null;
      callbacks.onDisconnect();
    }
  }

  private async readLoop(callbacks: {
    onLine: (line: string) => void;
    onDisconnect: () => void;
    onError: (message: string) => void;
  }): Promise<void> {
    if (!this.port?.readable) {
      callbacks.onError('Selected serial port has no readable stream.');
      await this.disconnect();
      callbacks.onDisconnect();
      return;
    }

    try {
      while (this.port?.readable && this.keepReading) {
        this.reader = this.port.readable.getReader();
        try {
          while (this.keepReading) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value) {
              const chunk = this.decoder.decode(value, { stream: true });
              this.lineBuffer += chunk;
              const lines = this.lineBuffer.split(/\r?\n/);
              this.lineBuffer = lines.pop() ?? '';
              for (const line of lines) {
                if (!this.syncedFirstNewline) {
                  // Discard the first partial fragment after port open/DTR reset
                  // so startup UART noise doesn't create bogus channel keys
                  this.syncedFirstNewline = true;
                  continue;
                }
                if (line.trim().length > 0) {
                  callbacks.onLine(line);
                }
              }
            }
          }
        } finally {
          this.reader.releaseLock();
          this.reader = null;
        }
      }
    } catch (err) {
      if (this.keepReading) {
        callbacks.onError(
          err instanceof Error ? err.message : 'Serial stream interrupted.'
        );
      }
    } finally {
      await this.disconnect();
      callbacks.onDisconnect();
    }
  }

  public async sendLine(text: string): Promise<void> {
    if (!this.port?.writable) return;
    const writer = this.port.writable.getWriter();
    try {
      const encoded = new TextEncoder().encode(`${text.trim()}\n`);
      await writer.write(encoded);
    } finally {
      writer.releaseLock();
    }
  }

  public async disconnect(): Promise<void> {
    this.keepReading = false;
    try {
      if (this.reader) {
        await this.reader.cancel();
        this.reader.releaseLock();
        this.reader = null;
      }
    } catch {
      // Ignore cancel race
    }
    try {
      if (this.port) {
        await this.port.close();
      }
    } catch {
      // Ignore close race
    } finally {
      this.port = null;
      this.lineBuffer = '';
    }
  }
}

export interface SimulatorPresetMeta {
  id: SimulatorPresetId;
  name: string;
  subtitle: string;
  defaultControlChannel: string;
  channels: ChannelDefinition[];
}

export const SIMULATOR_PRESETS: Record<SimulatorPresetId, SimulatorPresetMeta> = {
  'line-array': {
    id: 'line-array',
    name: 'Multi-Channel Line Array',
    subtitle: '5x IR reflectance sensors + computed centroid tracking error',
    defaultControlChannel: 'line_err',
    channels: [
      { id: 'line_err', key: 'line_err', label: 'Line Error', unit: 'mm', color: CHANNEL_PALETTE[0], visible: true, minHint: -50, maxHint: 50 },
      { id: 'ir_l2', key: 'ir_l2', label: 'IR Left-2', unit: 'raw', color: CHANNEL_PALETTE[1], visible: true, minHint: 0, maxHint: 1000 },
      { id: 'ir_l1', key: 'ir_l1', label: 'IR Left-1', unit: 'raw', color: CHANNEL_PALETTE[2], visible: true, minHint: 0, maxHint: 1000 },
      { id: 'ir_c', key: 'ir_c', label: 'IR Center', unit: 'raw', color: CHANNEL_PALETTE[3], visible: true, minHint: 0, maxHint: 1000 },
      { id: 'ir_r1', key: 'ir_r1', label: 'IR Right-1', unit: 'raw', color: CHANNEL_PALETTE[4], visible: true, minHint: 0, maxHint: 1000 },
      { id: 'ir_r2', key: 'ir_r2', label: 'IR Right-2', unit: 'raw', color: CHANNEL_PALETTE[5], visible: false, minHint: 0, maxHint: 1000 },
    ],
  },
  'sonar-obstacle': {
    id: 'sonar-obstacle',
    name: 'Sonar Distance / Obstacle',
    subtitle: 'HC-SR04 ultrasonic rangefinder with filtered distance, velocity & echo quality',
    defaultControlChannel: 'dist_cm',
    channels: [
      { id: 'dist_cm', key: 'dist_cm', label: 'Sonar Distance', unit: 'cm', color: CHANNEL_PALETTE[0], visible: true, minHint: 0, maxHint: 160 },
      { id: 'dist_filt', key: 'dist_filt', label: 'Filtered Dist', unit: 'cm', color: CHANNEL_PALETTE[2], visible: true, minHint: 0, maxHint: 160 },
      { id: 'approach_vel', key: 'approach_vel', label: 'Approach Vel', unit: 'cm/s', color: CHANNEL_PALETTE[1], visible: true, minHint: -60, maxHint: 60 },
      { id: 'echo_qual', key: 'echo_qual', label: 'Echo Quality', unit: '%', color: CHANNEL_PALETTE[3], visible: true, minHint: 0, maxHint: 100 },
    ],
  },
  'imu-tilt': {
    id: 'imu-tilt',
    name: 'IMU Tilt / Rate',
    subtitle: 'MPU-6050 pitch angle, gyro rate, Z-axis accel & actuator response',
    defaultControlChannel: 'pitch_deg',
    channels: [
      { id: 'pitch_deg', key: 'pitch_deg', label: 'Pitch Angle', unit: 'deg', color: CHANNEL_PALETTE[0], visible: true, minHint: -35, maxHint: 35 },
      { id: 'gyro_dps', key: 'gyro_dps', label: 'Gyro Rate', unit: '°/s', color: CHANNEL_PALETTE[1], visible: true, minHint: -120, maxHint: 120 },
      { id: 'accel_z', key: 'accel_z', label: 'Accel Z', unit: 'g', color: CHANNEL_PALETTE[2], visible: true, minHint: 0.4, maxHint: 1.5 },
      { id: 'motor_pwm', key: 'motor_pwm', label: 'Motor Drive', unit: '%', color: CHANNEL_PALETTE[4], visible: true, minHint: -100, maxHint: 100 },
    ],
  },
};

/**
 * Built-in deterministic-plus-stochastic multi-sensor physics simulator.
 * Supports optional closed-loop feedback from the ControlLoopEngine so tuning PID
 * visibly changes plant dynamics during live hackathon demos.
 */
export class MultiSensorSimulator {
  private seq = 0;
  private simTimeSec = 0;
  private plantPos = 18;
  private plantVel = 0;
  private filteredDist = 65;
  private bumpImpulse = 0;
  private droppedPending = false;

  public reset(preset: SimulatorPresetId): void {
    this.seq = 0;
    this.simTimeSec = 0;
    this.bumpImpulse = 0;
    this.droppedPending = false;
    if (preset === 'line-array') {
      this.plantPos = 22;
      this.plantVel = 0;
    } else if (preset === 'sonar-obstacle') {
      this.plantPos = 82;
      this.plantVel = -4;
      this.filteredDist = 82;
    } else {
      this.plantPos = 14;
      this.plantVel = 0;
    }
  }

  public triggerBump(magnitude = 1): void {
    this.bumpImpulse = magnitude;
  }

  public step(
    config: SimulatorConfig,
    controlOutput: number,
    nowMs = Date.now()
  ): TelemetryFrame | null {
    const dt = 1 / Math.max(config.sampleRateHz, 5);
    this.simTimeSec += dt;

    // Simulate serial packet dropout if configured
    if (config.dropoutRate > 0 && Math.random() < config.dropoutRate) {
      this.droppedPending = true;
      return null;
    }

    const droppedBefore = this.droppedPending;
    this.droppedPending = false;
    this.seq += 1;

    const noise = config.noiseLevel;
    const glitchHit = config.glitchRate > 0 && Math.random() < config.glitchRate;
    const disturbanceForce = config.disturbanceActive
      ? 6.5 + Math.sin(this.simTimeSec * 0.75) * 2.2
      : 0;
    const bump = this.bumpImpulse;
    this.bumpImpulse = 0;

    if (config.preset === 'line-array') {
      const trackCurve =
        Math.sin(this.simTimeSec * 0.55) * 14 +
        Math.sin(this.simTimeSec * 1.4) * 3.5;

      if (config.closedLoopFeedback) {
        // Second-order lateral robot dynamics:
        // Low passive friction (0.38) so high Kp + high Ki + zero Kd sustains unmistakable
        // oscillation, while well-tuned Kp (1.5-3.5) + Kd (0.8-1.8) + Ki (0.3-0.8) converges smoothly to 0.
        const roadPush = Math.sin(this.simTimeSec * 0.55) * 1.8;
        const accel =
          controlOutput * 1.35 -
          this.plantVel * 0.38 +
          disturbanceForce * 0.85 +
          roadPush +
          bump * 210;
        this.plantVel += accel * dt;
        this.plantPos += this.plantVel * dt;
      } else {
        this.plantPos =
          trackCurve +
          (config.disturbanceActive ? 11 : 0) +
          bump * 18 * Math.exp(-0.5);
        this.plantVel = Math.cos(this.simTimeSec * 0.55) * 10;
      }

      this.plantPos = clamp(this.plantPos, -48, 48);
      const glitchOffset = glitchHit ? (Math.random() > 0.5 ? 24 : -24) : 0;
      const noisyErr = this.plantPos + gaussian() * noise * 2.4 + glitchOffset;

      // 5 IR sensors centered at -30, -15, 0, +15, +30 mm
      const sensorCenters = [-30, -15, 0, 15, 30];
      const irValues = sensorCenters.map((center) => {
        const d = noisyErr - center;
        const response = 880 * Math.exp(-(d * d) / (2 * 11 * 11)) + 75;
        return round2(clamp(response + gaussian() * noise * 45, 0, 1023));
      });

      const values: Record<string, number> = {
        line_err: round2(noisyErr),
        ir_l2: irValues[0],
        ir_l1: irValues[1],
        ir_c: irValues[2],
        ir_r1: irValues[3],
        ir_r2: irValues[4],
      };

      return {
        timestamp: nowMs,
        seq: this.seq,
        values,
        rawLine: `line_err:${values.line_err} ir_l2:${values.ir_l2} ir_l1:${values.ir_l1} ir_c:${values.ir_c} ir_r1:${values.ir_r1} ir_r2:${values.ir_r2}`,
        source: 'simulator',
        parserFormat: 'simulator',
        droppedBefore,
      };
    }

    if (config.preset === 'sonar-obstacle') {
      if (config.closedLoopFeedback) {
        const accel =
          controlOutput * 0.9 -
          this.plantVel * 1.4 +
          disturbanceForce * 0.65 +
          bump * 260;
        this.plantVel += accel * dt;
        this.plantPos += this.plantVel * dt;
      } else {
        const targetWave =
          58 +
          Math.sin(this.simTimeSec * 0.7) * 32 +
          Math.cos(this.simTimeSec * 1.9) * 8 +
          (config.disturbanceActive ? -18 : 0);
        const prev = this.plantPos;
        this.plantPos = targetWave + bump * 24;
        this.plantVel = (this.plantPos - prev) / dt;
      }

      this.plantPos = clamp(this.plantPos, 4, 155);
      // Ultrasonic multipath echo dropout / spike
      const spike = glitchHit ? (Math.random() > 0.35 ? 65 : -25) : 0;
      const rawDist = clamp(
        this.plantPos + gaussian() * noise * 2.8 + spike,
        2,
        180
      );
      this.filteredDist = this.filteredDist * 0.78 + rawDist * 0.22;
      const echoQuality = clamp(
        96 - noise * 28 - (glitchHit ? 52 : 0) - Math.abs(this.plantVel) * 0.25 + gaussian() * 2.5,
        10,
        100
      );

      const values: Record<string, number> = {
        dist_cm: round2(rawDist),
        dist_filt: round2(this.filteredDist),
        approach_vel: round2(clamp(this.plantVel + gaussian() * noise * 2.5, -80, 80)),
        echo_qual: round2(echoQuality),
      };

      return {
        timestamp: nowMs,
        seq: this.seq,
        values,
        rawLine: `${values.dist_cm},${values.dist_filt},${values.approach_vel},${values.echo_qual}`,
        source: 'simulator',
        parserFormat: 'simulator',
        droppedBefore,
      };
    }

    // IMU Tilt / Rate preset (self-balancing pendulum-like dynamics)
    if (config.closedLoopFeedback) {
      const gravityTorque = Math.sin((this.plantPos * Math.PI) / 180) * 28;
      const accel =
        gravityTorque +
        controlOutput * 1.25 -
        this.plantVel * 1.35 +
        disturbanceForce * 0.65 +
        bump * 190;
      this.plantVel += accel * dt;
      this.plantPos += this.plantVel * dt;
    } else {
      const tiltWave =
        Math.sin(this.simTimeSec * 1.25) * 16 +
        Math.sin(this.simTimeSec * 3.4) * 3.5 +
        (config.disturbanceActive ? 10 : 0);
      const prev = this.plantPos;
      this.plantPos = tiltWave + bump * 15;
      this.plantVel = (this.plantPos - prev) / dt;
    }

    this.plantPos = clamp(this.plantPos, -34, 34);
    const glitchDeg = glitchHit ? (Math.random() > 0.5 ? 14 : -14) : 0;
    const pitchDeg = this.plantPos + gaussian() * noise * 1.8 + glitchDeg;
    const gyroDps = this.plantVel + gaussian() * noise * 8.5 + glitchDeg * 3;
    const accelZ =
      Math.cos((pitchDeg * Math.PI) / 180) + gaussian() * noise * 0.08;

    const values: Record<string, number> = {
      pitch_deg: round2(pitchDeg),
      gyro_dps: round2(clamp(gyroDps, -180, 180)),
      accel_z: round2(clamp(accelZ, 0.2, 1.8)),
      motor_pwm: round2(clamp(controlOutput, -100, 100)),
    };

    return {
      timestamp: nowMs,
      seq: this.seq,
      values,
      rawLine: `pitch_deg:${values.pitch_deg} gyro_dps:${values.gyro_dps} accel_z:${values.accel_z} motor_pwm:${values.motor_pwm}`,
      source: 'simulator',
      parserFormat: 'simulator',
      droppedBefore,
    };
  }
}

/**
 * Computes real-time min / max / mean / jitter stats for all visible & discovered channels.
 */
export function computeChannelStats(
  frames: TelemetryFrame[],
  channels: ChannelDefinition[]
): Record<string, ChannelStats> {
  const result: Record<string, ChannelStats> = {};
  const recent = frames.slice(-150);

  for (const ch of channels) {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let count = 0;
    let current = 0;
    let diffSqSum = 0;
    let prev: number | null = null;

    for (const frame of recent) {
      const val = frame.values[ch.key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        if (val < min) min = val;
        if (val > max) max = val;
        sum += val;
        current = val;
        if (prev !== null) {
          const d = val - prev;
          diffSqSum += d * d;
        }
        prev = val;
        count++;
      }
    }

    result[ch.id] = {
      channelId: ch.id,
      current: count > 0 ? round2(current) : 0,
      min: count > 0 ? round2(min) : 0,
      max: count > 0 ? round2(max) : 0,
      mean: count > 0 ? round2(sum / count) : 0,
      jitter: count > 1 ? round2(Math.sqrt(diffSqSum / (count - 1))) : 0,
      sampleCount: count,
    };
  }

  return result;
}

/**
 * Computes stream health: effective Hz, inter-frame timing jitter, and dropout rate.
 */
export function computeStreamHealth(
  frames: TelemetryFrame[],
  totalFrames: number,
  droppedFrames: number,
  parserMode: 'board-preset' | 'universal-fallback',
  lastDetectedFormat: string
): StreamHealthStats {
  const recent = frames.slice(-60);
  if (recent.length < 2) {
    return {
      sampleRateHz: 0,
      totalFrames,
      droppedFrames,
      dropoutPercent:
        totalFrames + droppedFrames > 0
          ? round2((droppedFrames / (totalFrames + droppedFrames)) * 100)
          : 0,
      avgInterFrameMs: 0,
      jitterMs: 0,
      parserMode,
      lastDetectedFormat,
    };
  }

  const deltas: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const dt = recent[i].timestamp - recent[i - 1].timestamp;
    if (dt > 0 && dt < 5000) {
      deltas.push(dt);
    }
  }

  const avgMs =
    deltas.length > 0
      ? deltas.reduce((acc, d) => acc + d, 0) / deltas.length
      : 0;
  const variance =
    deltas.length > 1
      ? deltas.reduce((acc, d) => acc + (d - avgMs) * (d - avgMs), 0) /
        deltas.length
      : 0;
  const jitterMs = Math.sqrt(variance);
  const sampleRateHz = avgMs > 0 ? 1000 / avgMs : 0;
  const denom = Math.max(totalFrames + droppedFrames, 1);

  return {
    sampleRateHz: round2(sampleRateHz),
    totalFrames,
    droppedFrames,
    dropoutPercent: round2((droppedFrames / denom) * 100),
    avgInterFrameMs: round2(avgMs),
    jitterMs: round2(jitterMs),
    parserMode,
    lastDetectedFormat,
  };
}

function gaussian(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}
