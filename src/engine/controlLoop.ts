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

  /**
   * Trims stale pre-tune history and clamps windup when PID gains are adjusted
   * so stability metrics and health status immediately evaluate the new gains.
   */
  public onGainsChanged(): void {
    this.integral *= 0.25;
    this.prevDerivative = 0;
    if (this.history.length > 10) {
      this.history = this.history.slice(-10);
    }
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
        steadyStateError:
          samples.length > 0 ? round2(samples[samples.length - 1].error) : 0,
        oscillationIndex: 0,
        saturationPercent: 0,
        stabilityStatus: 'idle',
      };
    }

    // Use a responsive 3-second evaluation window (~75 samples at 25 Hz)
    // and a recent ~1.4-second tail (~35 samples) so retuning PID shows improvement quickly.
    const windowSamples = samples.slice(-75);
    const recentTail = windowSamples.slice(-Math.min(35, windowSamples.length));
    const finalTail = windowSamples.slice(-Math.max(8, Math.floor(windowSamples.length * 0.25)));

    const steadyStateError =
      finalTail.reduce((acc, s) => acc + s.error, 0) / finalTail.length;

    const saturatedCount = recentTail.filter((s) => s.saturated).length;
    const saturationPercent = (saturatedCount / recentTail.length) * 100;

    // Physically meaningful tolerance band so tiny sensor noise around setpoint
    // is never misclassified as oscillation or unsettled behavior.
    const setpoint = config.setpoint;
    const pvValues = windowSamples.map((s) => s.processVariable);
    const pvMin = Math.min(...pvValues);
    const pvMax = Math.max(...pvValues);
    const firstSample = windowSamples[0];
    const initialDelta = setpoint - firstSample.processVariable;

    const settleBand = Math.max(Math.abs(setpoint) * 0.05, 2.2);
    const stepReference = Math.max(
      Math.abs(initialDelta),
      Math.abs(setpoint) * 0.25,
      pvMax - pvMin,
      12
    );

    let peakOvershoot = 0;
    if (initialDelta >= 0) {
      peakOvershoot = Math.max(0, pvMax - setpoint);
    } else {
      peakOvershoot = Math.max(0, setpoint - pvMin);
    }
    const effectiveOvershoot =
      peakOvershoot <= settleBand ? 0 : peakOvershoot;
    const overshootPercent = clamp(
      (effectiveOvershoot / stepReference) * 100,
      0,
      200
    );

    // Settling time: last sample outside settleBand
    let lastOutsideIdx = -1;
    for (let i = 0; i < windowSamples.length; i++) {
      if (Math.abs(windowSamples[i].error) > settleBand) {
        lastOutsideIdx = i;
      }
    }

    const tailRmsError = Math.sqrt(
      finalTail.reduce((acc, s) => acc + s.error * s.error, 0) / finalTail.length
    );

    let settlingTimeSec: number | null = null;
    if (lastOutsideIdx === -1) {
      settlingTimeSec = 0;
    } else if (
      lastOutsideIdx < windowSamples.length - 4 ||
      tailRmsError <= settleBand
    ) {
      settlingTimeSec = Math.max(
        0,
        (windowSamples[lastOutsideIdx].timestamp - windowSamples[0].timestamp) /
          1000
      );
    }

    // Oscillation / ringing index measured on the recent tail:
    // Only count genuine swings that cross outside a noise deadband (0.75 * settleBand)
    const swingDeadband = settleBand * 0.75;
    let signChanges = 0;
    let prevSign = 0;
    let recentAbsErrorSum = 0;
    let recentMinErr = Infinity;
    let recentMaxErr = -Infinity;

    for (const s of recentTail) {
      recentAbsErrorSum += Math.abs(s.error);
      if (s.error < recentMinErr) recentMinErr = s.error;
      if (s.error > recentMaxErr) recentMaxErr = s.error;

      const sign =
        Math.abs(s.error) <= swingDeadband ? 0 : Math.sign(s.error);
      if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
        signChanges++;
      }
      if (sign !== 0) prevSign = sign;
    }

    const recentDurationSec = Math.max(
      (recentTail[recentTail.length - 1].timestamp - recentTail[0].timestamp) /
        1000,
      0.4
    );
    const crossingsPerSec = signChanges / recentDurationSec;
    const peakToPeak = Math.max(0, recentMaxErr - recentMinErr);
    const meanAbsError = recentAbsErrorSum / recentTail.length;

    let oscillationIndex = 0;
    if (peakToPeak > settleBand * 1.4 && signChanges >= 1) {
      const energy = Math.min(meanAbsError / settleBand, 3);
      oscillationIndex = clamp(
        Math.round(crossingsPerSec * 22 * (0.35 + 0.65 * energy)),
        0,
        100
      );
    } else if (tailRmsError > settleBand * 1.5 && signChanges > 0) {
      oscillationIndex = clamp(Math.round(crossingsPerSec * 15), 0, 100);
    }

    let stabilityStatus: StabilityStatus = 'stable';
    if (saturationPercent > 40) {
      stabilityStatus = 'saturated';
    } else if (oscillationIndex >= 42) {
      stabilityStatus = 'oscillating';
    } else if (
      tailRmsError > settleBand * 1.15 &&
      (overshootPercent > 20 || settlingTimeSec === null)
    ) {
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
        kp: 2.2,
        ki: 0.45,
        kd: 1.1,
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
        kp: 2.0,
        ki: 0.45,
        kd: 1.0,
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
        kp: 3.2,
        ki: 0.6,
        kd: 1.35,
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
