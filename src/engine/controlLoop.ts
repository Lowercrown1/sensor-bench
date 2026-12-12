import type {
  ControlLoopConfig,
  ControlLoopSample,
  ControlStabilityMetrics,
  StabilityStatus,
} from '../types/telemetry';

export class ControlLoopEngine {
  private integral = 0;
  private prevError: number | null = null;
  private prevDerivative = 0;
  private prevTimestamp: number | null = null;
  private prevThresholdOutput = 0;
  private history: ControlLoopSample[] = [];
  private readonly maxHistory: number;

  constructor(maxHistory = 240) {
    this.maxHistory = maxHistory;
  }

  public reset(): void {
    this.integral = 0;
    this.prevError = null;
    this.prevDerivative = 0;
    this.prevTimestamp = null;
    this.prevThresholdOutput = 0;
    this.history = [];
  }

  public getHistory(): ControlLoopSample[] {
    return this.history;
  }

  public step(
    processVariable: number,
    timestamp: number,
    config: ControlLoopConfig
  ): ControlLoopSample {
    const dtRaw =
      this.prevTimestamp === null ? 0.04 : (timestamp - this.prevTimestamp) / 1000;
    const dt = Math.min(Math.max(dtRaw, 0.005), 0.5);
    this.prevTimestamp = timestamp;

    const error = config.setpoint - processVariable;
    let pTerm = 0;
    let iTerm = 0;
    let dTerm = 0;
    let rawOutput = 0;

    if (config.mode === 'pid') {
      pTerm = config.kp * error;

      const candidateIntegral = this.integral + error * dt;
      const rawDerivative =
        this.prevError === null ? 0 : (error - this.prevError) / dt;

      const alpha = Math.min(Math.max(config.derivativeFilterAlpha, 0.05), 1);
      const filteredDerivative =
        alpha * rawDerivative + (1 - alpha) * this.prevDerivative;
      this.prevDerivative = filteredDerivative;
      this.prevError = error;

      dTerm = config.kd * filteredDerivative;

      const tentativeOutput = pTerm + config.ki * candidateIntegral + dTerm;
      const clampedTentative = clamp(
        tentativeOutput,
        config.outputMin,
        config.outputMax
      );
      const isSaturated = tentativeOutput !== clampedTentative;

      if (config.antiWindup) {
        // Conditional integration: only integrate if not pushing further into saturation
        const pushingHigher =
          tentativeOutput > config.outputMax && error > 0;
        const pushingLower =
          tentativeOutput < config.outputMin && error < 0;
        if (!isSaturated || (!pushingHigher && !pushingLower)) {
          this.integral = candidateIntegral;
        }
      } else {
        this.integral = candidateIntegral;
      }

      iTerm = config.ki * this.integral;
      rawOutput = pTerm + iTerm + dTerm;
    } else {
      // Hysteresis threshold bang-bang controller
      const high = Math.max(config.thresholdHigh, config.thresholdLow);
      const low = Math.min(config.thresholdHigh, config.thresholdLow);

      if (processVariable < low) {
        this.prevThresholdOutput = config.outputMax;
      } else if (processVariable > high) {
        this.prevThresholdOutput = config.outputMin;
      }
      rawOutput = this.prevThresholdOutput;
      pTerm = rawOutput;
      this.prevError = error;
    }

    const output = clamp(rawOutput, config.outputMin, config.outputMax);
    const saturated =
      Math.abs(output - config.outputMax) < 1e-6 ||
      Math.abs(output - config.outputMin) < 1e-6 ||
      Math.abs(rawOutput - output) > 1e-6;

    const sample: ControlLoopSample = {
      timestamp,
      setpoint: config.setpoint,
      processVariable,
      error,
      pTerm,
      iTerm,
      dTerm,
      output,
      saturated,
    };

    this.history.push(sample);
    if (this.history.length > this.maxHistory) {
      this.history.splice(0, this.history.length - this.maxHistory);
    }

    return sample;
  }

  public computeStabilityMetrics(
    config: ControlLoopConfig
  ): ControlStabilityMetrics {
    const samples = this.history;
    if (samples.length < 8) {
      return {
        overshootPercent: 0,
        settlingTimeSec: null,
        steadyStateError: samples.length > 0 ? samples[samples.length - 1].error : 0,
        oscillationIndex: 0,
        saturationPercent: 0,
        stabilityStatus: 'idle',
      };
    }

    const windowSamples = samples.slice(-120);
    const tailCount = Math.max(6, Math.floor(windowSamples.length * 0.2));
    const tail = windowSamples.slice(-tailCount);

    const steadyStateError =
      tail.reduce((acc, s) => acc + s.error, 0) / tail.length;

    const saturatedCount = windowSamples.filter((s) => s.saturated).length;
    const saturationPercent = (saturatedCount / windowSamples.length) * 100;

    // Estimate overshoot relative to setpoint and signal span
    const pvValues = windowSamples.map((s) => s.processVariable);
    const pvMin = Math.min(...pvValues);
    const pvMax = Math.max(...pvValues);
    const firstSample = windowSamples[0];
    const setpoint = config.setpoint;
    const initialDelta = setpoint - firstSample.processVariable;
    const referenceSpan = Math.max(
      Math.abs(initialDelta),
      Math.abs(setpoint) * 0.25,
      pvMax - pvMin,
      1
    );

    let peakOvershoot = 0;
    if (initialDelta >= 0) {
      peakOvershoot = Math.max(0, pvMax - setpoint);
    } else {
      peakOvershoot = Math.max(0, setpoint - pvMin);
    }
    const overshootPercent = clamp((peakOvershoot / referenceSpan) * 100, 0, 200);

    // Settling time: last point outside ±5% band of referenceSpan around setpoint
    const settleBand = Math.max(referenceSpan * 0.05, 0.5);
    let lastOutsideIdx = -1;
    for (let i = 0; i < windowSamples.length; i++) {
      if (Math.abs(windowSamples[i].error) > settleBand) {
        lastOutsideIdx = i;
      }
    }

    let settlingTimeSec: number | null = null;
    if (lastOutsideIdx === -1) {
      settlingTimeSec = 0;
    } else if (lastOutsideIdx < windowSamples.length - 4) {
      settlingTimeSec = Math.max(
        0,
        (windowSamples[lastOutsideIdx].timestamp - windowSamples[0].timestamp) /
          1000
      );
    }

    // Oscillation / ringing index based on error sign reversals and amplitude
    let signChanges = 0;
    let prevSign = 0;
    let absErrorSum = 0;
    for (const s of windowSamples) {
      absErrorSum += Math.abs(s.error);
      const sign = Math.abs(s.error) < settleBand * 0.25 ? 0 : Math.sign(s.error);
      if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
        signChanges++;
      }
      if (sign !== 0) prevSign = sign;
    }

    const durationSec = Math.max(
      (windowSamples[windowSamples.length - 1].timestamp -
        windowSamples[0].timestamp) /
        1000,
      0.5
    );
    const crossingsPerSec = signChanges / durationSec;
    const meanAbsError = absErrorSum / windowSamples.length;
    const oscillationEnergy = Math.min(meanAbsError / Math.max(settleBand, 0.5), 3);
    const oscillationIndex = clamp(
      Math.round(crossingsPerSec * 14 * (0.4 + 0.6 * oscillationEnergy)),
      0,
      100
    );

    let stabilityStatus: StabilityStatus = 'stable';
    if (saturationPercent > 40) {
      stabilityStatus = 'saturated';
    } else if (oscillationIndex >= 48) {
      stabilityStatus = 'oscillating';
    } else if (overshootPercent > 18 || settlingTimeSec === null) {
      stabilityStatus = 'underdamped';
    }

    return {
      overshootPercent: round2(overshootPercent),
      settlingTimeSec: settlingTimeSec === null ? null : round2(settlingTimeSec),
      steadyStateError: round2(steadyStateError),
      oscillationIndex,
      saturationPercent: round2(saturationPercent),
      stabilityStatus,
    };
  }
}

export function getDefaultControlConfig(
  preset: 'line-array' | 'sonar-obstacle' | 'imu-tilt' | 'generic',
  targetChannelId: string
): ControlLoopConfig {
  switch (preset) {
    case 'line-array':
      return {
        mode: 'pid',
        targetChannelId,
        setpoint: 0,
        kp: 1.8,
        ki: 0.25,
        kd: 0.45,
        thresholdHigh: 12,
        thresholdLow: -12,
        outputMin: -100,
        outputMax: 100,
        antiWindup: true,
        derivativeFilterAlpha: 0.35,
      };
    case 'sonar-obstacle':
      return {
        mode: 'pid',
        targetChannelId,
        setpoint: 45,
        kp: 2.2,
        ki: 0.4,
        kd: 0.3,
        thresholdHigh: 52,
        thresholdLow: 38,
        outputMin: -100,
        outputMax: 100,
        antiWindup: true,
        derivativeFilterAlpha: 0.3,
      };
    case 'imu-tilt':
      return {
        mode: 'pid',
        targetChannelId,
        setpoint: 0,
        kp: 3.4,
        ki: 0.55,
        kd: 0.75,
        thresholdHigh: 4,
        thresholdLow: -4,
        outputMin: -100,
        outputMax: 100,
        antiWindup: true,
        derivativeFilterAlpha: 0.4,
      };
    default:
      return {
        mode: 'pid',
        targetChannelId,
        setpoint: 50,
        kp: 1.5,
        ki: 0.2,
        kd: 0.25,
        thresholdHigh: 60,
        thresholdLow: 40,
        outputMin: -100,
        outputMax: 100,
        antiWindup: true,
        derivativeFilterAlpha: 0.35,
      };
  }
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}
