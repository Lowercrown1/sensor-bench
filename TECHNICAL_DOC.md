# SensorBench Studio — Technical Product Document

**Live Application:** https://sensorbench-ist.web.app  
**Repository:** https://github.com/Lowercrown1/sensor-bench  
**Stack:** TypeScript · React 19 · Vite 6 · Tailwind CSS · Web Serial API · `@google/genai` (`gemini-3.5-flash-lite`) · Firebase Hosting & Firestore

---

## 1. Executive Summary & Problem Statement

### Executive Summary
**SensorBench Studio** is a browser-native hardware telemetry workbench for real-time multi-sensor inspection, closed-loop PID control tuning, Hardware-in-the-Loop (**Digital to Analog Plant**) simulation, and AI-assisted root-cause diagnostics. Built for robotics builders, embedded engineers, and rapid prototyping teams, it eliminates native serial driver setup by streaming live microcontroller data directly into a Chromium browser via the **Web Serial API** while coupling an interactive PID tuner with structured **Gemini AI** diagnostics.

### Problem Statement
Developing and tuning embedded sensor systems—such as an Arduino driving an **8-channel IR line-following array (`A1`–`A8` / `S1`–`S8`)**, an ultrasonic rangefinder (`HC-SR04`), or an IMU (`MPU-6050`)—is notoriously slow, noisy, and error-prone:

1. **Blind Tuning via Plain Text Serial Monitors:** Standard IDE serial monitors scroll raw numbers too fast to inspect overshoot, settling time, ringing, or inter-packet timing jitter. Engineers end up guessing `Kp`, `Ki`, and `Kd` gains through tedious edit–compile–flash cycles.
2. **Fragile Protocol Assumptions:** Custom hackathon and lab boards output inconsistent serial formats (CSV, whitespace-separated columns, `key:value` pairs, JSON, or mixed debug text), plus garbled UART reset fragments when a COM port opens—frequently breaking rigid plotting tools.
3. **Hard-to-Separate Root Causes:** High-frequency sensor noise, floating grounds, `5V` vs. `3.3V` logic/ADC mismatches, packet dropouts, integral windup, and excessive proportional gain all look superficially similar ("the robot wobbles"). Without correlated telemetry metrics and board-aware diagnostics, teams waste hours chasing firmware bugs when the root cause is wiring—or vice versa.
4. **No Safe Bench Loop Without a Full Track:** Testing closed-loop PID stability alongside real hardware typically requires a complete physical track or actuator rig, slowing iteration during bench bring-up.

**SensorBench Studio** solves all four gaps in a single web workspace: automatic multi-format serial parsing, 60 fps multi-channel oscilloscope visualization, live PID stability analytics, an optional **Digital to Analog Plant** closed-loop mode alongside live USB serial, and 1-click **Gemini AI** root-cause analysis with actionable wiring and gain patches.

---

## 2. System Architecture & Google Cloud Stack

![System Architecture](./architecture.jpg)

```mermaid
flowchart LR
  subgraph Edge["1. Hardware Edge"]
    MCU["Arduino Nano / Uno / ESP32 / Custom Board"]
    IR["8-Way IR Line Array (A1-A8 / S1-S8)"]
    IR --> MCU
  end

  subgraph Client["2. Client Telemetry Engine (React + TS + Vite)"]
    WS["Web Serial API (9600-921600 baud)"]
    UP["Universal Line Parser & Auto-Channel Discovery"]
    OSC["HTML5 Canvas Oscilloscope & Stream Health Stats"]
    WS --> UP --> OSC
  end

  subgraph ControlAI["3. AI & Control Layer"]
    PID["ControlLoopEngine (PID + Anti-Windup + D-LPF)"]
    HIL["Digital to Analog Plant / Multi-Sensor Simulator"]
    GEM["Gemini Service (@google/genai: gemini-3.5-flash-lite)"]
    HEUR["Offline Heuristic Fallback Engine"]
    OSC --> PID
    PID <--> HIL
    OSC --> GEM
    PID --> GEM
    GEM -. "Offline / No Key" .-> HEUR
  end

  subgraph GCP["4. Google Cloud & Persistence"]
    FH["Firebase Hosting (sensorbench-ist)"]
    AUTH["Firebase Auth (Google / Guest)"]
    FS["Cloud Firestore + localStorage Fallback"]
    Client --- FH
    Client --- AUTH
    Client --- FS
  end

  MCU -- "USB UART (9600 baud)" --> WS
```

### Architectural Layers

#### Layer 1 — Hardware Edge
- **Supported Board Profiles (`src/types/telemetry.ts`):**
  - **Arduino Nano (`5V`):** `5.0V` Vref, 10-bit ADC (`0–1023`), default `9600` baud UART.
  - **ESP32 (`3.3V`):** `3.3V` Vref, 12-bit ADC (`0–4095`), default `115200` baud UART.
  - **Other (Generic / Custom):** Universal auto-parsing mode with user-editable voltage reference, baud rate, channel labels/units, and free-text hardware notes forwarded to Gemini.
- **Physical Sensor Array:** Connects an 8-way IR reflectance bar (`A1`–`A8` / `S1`–`S8`) or any analog/digital sensor array to the Arduino, streaming newline-delimited frames over USB serial at `9600` baud (configurable up to `921600` baud).

#### Layer 2 — Client Telemetry & Visualization Engine
- **Frontend Stack:** React 19, TypeScript 5.7 (strict mode), Vite 6, Tailwind CSS 3, Lucide icons.
- **Web Serial Manager (`src/engine/serialAndSimEngine.ts`):** Uses Chromium's `navigator.serial` API with manual `Uint8Array` `TextDecoder` streaming, safe reader cancellation on disconnect, TX command transmission, control-byte sanitization, and automatic first-newline synchronization (`syncedFirstNewline`) to discard garbled Arduino DTR reset fragments on port open.
- **Universal Parser & Auto-Discovery:** Extracts finite numeric channels from JSON, `key:value` / `key=value`, CSV, whitespace, or mixed debug text without throwing errors. Automatically replaces untouched placeholder preset cards (`A0 Sensor`–`Bus Voltage`) when named serial keys arrive, and allows inline channel renaming, unit editing, trace toggling, and 1-click channel removal.
- **Live Oscilloscope (`src/components/TelemetryChart.tsx`):** High-DPI (`devicePixelRatio`-scaled) HTML5 Canvas renderer supporting `5s` / `10s` / `20s` windows, auto-scaling or manual Y-bounds, trace freeze inspection, dropout markers, and live per-channel min/max/noise readouts.

#### Layer 3 — AI & Control Layer
- **Closed-Loop PID & Threshold Engine (`src/engine/controlLoop.ts`):** Computes real-time proportional (`P`), integral (`I`), and filtered derivative (`D`) terms, conditional anti-windup clamping, actuator saturation tracking, and live stability metrics.
- **Digital to Analog Plant Mode & Built-In Simulator (`src/engine/serialAndSimEngine.ts`):**
  - Provides physics presets for **Multi-Channel Line Array**, **Sonar Distance / Obstacle**, and **IMU Tilt / Rate** with configurable noise, packet dropout, spike glitches, load disturbances, and step bumps.
  - **Digital to Analog Plant (HIL):** When a USB serial device is connected (`serialConnected === true`), users can toggle **Digital to Analog Plant** alongside their active `USB CONNECTED · LIVE SERIAL` link—keeping the USB port connected and logging incoming USB lines (`usb-rx`) while running closed-loop virtual plant physics and PID tuning interactively.
- **Gemini AI Diagnostics (`src/services/geminiService.ts`):**
  - Invokes `@google/genai` targeting **`gemini-3.5-flash-lite`** with `responseMimeType: "application/json"` and a strict `responseSchema` returning ranked root causes, confidence scores, board-specific electrical/serial notes, prioritized wiring/firmware/tuning steps, and a 1-click **`suggestedPid`** patch.
  - Supports multimodal wiring/breadboard photo uploads (`inlineData`) and pairs with an instant, deterministic **Offline Heuristic Check** (`local-heuristic-v1`) when offline or without an API key.

#### Layer 4 — Google Cloud Infrastructure
- **Firebase Hosting (`firebase.json`):** Hosts the static Vite production bundle on Google Cloud CDN at `https://sensorbench-ist.web.app` (project `sensorbench-ist`) with SPA rewrites and immutable asset caching (`max-age=31536000`).
- **Firebase Auth & Cloud Firestore (`src/services/firebaseService.ts`):** Supports Google Sign-In and Anonymous Guest sessions, persisting run snapshots (board metadata, channels, PID gains, stability metrics, compact 60-frame telemetry slice, and latest Gemini report) to `users/{uid}/sensorbench_runs/{runId}`. Automatically falls back to `localStorage` (`sensorbench_studio_runs_v1`) with zero runtime errors if Firebase env vars are absent or the browser is offline.

### Core Codebase Boundaries

| Module | Responsibility |
| --- | --- |
| `src/types/telemetry.ts` | Board profiles, channel definitions, telemetry frames, PID & stability types, Gemini schemas, `ChallengeExtensionContext` |
| `src/engine/serialAndSimEngine.ts` | `WebSerialManager`, universal line parser (`parseSerialLine`), `MultiSensorSimulator`, stream & channel statistics |
| `src/engine/controlLoop.ts` | `ControlLoopEngine` (PID + Threshold math, anti-windup, D-LPF, `onGainsChanged`, stability classification) |
| `src/services/geminiService.ts` | `@google/genai` (`gemini-3.5-flash-lite`) structured JSON & vision diagnostics + offline heuristic engine |
| `src/services/firebaseService.ts` | Firebase Auth + Firestore CRUD for runs/presets + `localStorage` offline mirror/fallback |
| `src/components/BoardAndSourceBar.tsx` | Board profile selector, Simulator / Web Serial switch, Digital to Analog Plant toggle, collapsible Advanced Controls & Raw Log |
| `src/components/TelemetryChart.tsx` | Real-time HTML5 Canvas oscilloscope, stream health stats, inline channel renaming & removal |
| `src/components/ControlLoopPanel.tsx` | Interactive PID / Threshold tuner with plain-English labels, dual-trace PV/Setpoint/Output plot, P/I/D bars, stability tiles |
| `src/components/GeminiDiagnosticsPanel.tsx` | "Diagnose with Gemini" workflow, photo upload, session API key drawer, structured report UI, 1-click Apply PID Gains |
| `src/components/QuickDemoBar.tsx` | One-click guided fault scenarios (`Wobbly Line Robot`, `Glitchy Sonar Sensor`, `Custom Unknown Board`) |
| `src/components/LiveHealthBanner.tsx` | Plain-English "What's Happening Right Now" status banner with direct **Fix with AI** trigger |
| `src/components/RunsVaultPanel.tsx` | Save/load snapshots, Firebase/Local sync badge, CSV & JSON telemetry export |
| `src/components/ChallengeExtensionSlot.tsx` | Isolated event-day extension slot receiving full live telemetry, PID patch, and serial injection hooks |

---

## 3. Serial Protocol & Telemetry Specification

### UART Transport Parameters
- **Default Arduino Profile:** `9600` baud, 8 data bits, no parity, 1 stop bit (`8N1`), newline-terminated (`\n` or `\r\n`).
- **Supported Baud Rates:** `9600`, `19200`, `38400`, `57600`, `115200`, `230400`, `460800`, `921600`.
- **Startup Reset Synchronization:** Opening a Chromium Web Serial port triggers Arduino's DTR auto-reset. `WebSerialManager` discards the initial partial byte fragment prior to the first newline (`\n`) and strips non-printable control characters (`[\x00-\x08\x0B-\x1F\x7F\uFFFD]`) before parsing.

### Supported Frame Formats (`A1`–`A8` / `S1`–`S8` + `line_err`)

`parseSerialLine()` evaluates every incoming line in deterministic precedence order without throwing exceptions:

1. **Key:Value / Key=Value (Recommended for 8-Way IR Arrays):**
   ```text
   A1:912 A2:884 A3:520 A4:145 A5:160 A6:610 A7:895 A8:920 line_err:-4.2
   ```
   ```text
   S1:1 S2:1 S3:0 S4:0 S5:1 S6:1 S7:1 S8:1 line_err:-12.5
   ```
   Optional trailing unit suffixes (e.g., `vbat=4.95V`, `dist:28.4cm`) are automatically captured into channel metadata.
2. **JSON Object Lines:**
   ```json
   {"A1":912,"A2":884,"A3":520,"A4":145,"A5":160,"A6":610,"A7":895,"A8":920,"line_err":-4.2}
   ```
3. **Pure CSV / Semicolon-Separated Values:**
   ```text
   912,884,520,145,160,610,895,920,-4.2
   ```
4. **Whitespace / Tab-Separated Values:**
   ```text
   912 884 520 145 160 610 895 920 -4.2
   ```
5. **Universal Mixed Fallback:**
   Extracts up to 12 finite numeric tokens from unstructured debug lines (automatically ignoring ESP32/bootloader banners such as `ets`, `rst:`, `boot:`, `ESP-ROM`).

### Sampling, Jitter & Dropout Tracking
- **Ring Buffer:** Retains the latest `400` parsed `TelemetryFrame` objects in memory (and `60` raw serial log entries for inspection and Gemini context).
- **Effective Sample Rate & Loop Delay Consistency (Timing Jitter):** Computed over the latest `60` inter-frame deltas $\Delta t_i = t_i - t_{i-1}$ (filtering pauses $\ge 5000\text{ ms}$):
  $$\text{Sample Rate (Hz)} = \frac{1000}{\overline{\Delta t}}, \qquad \text{Timing Jitter (ms)} = \sqrt{\frac{1}{N}\sum_{i=1}^{N}(\Delta t_i - \overline{\Delta t})^2}$$
- **Per-Channel Signal Noise (RMS Jitter):** Computed over the latest `150` samples per channel as the RMS successive sample difference $\sqrt{\frac{1}{n-1}\sum (x_i - x_{i-1})^2}$, alongside live `current`, `min`, `max`, and `mean`.
- **Packet Dropout Tracking:** Tracks dropped frames (`droppedFrames / (totalFrames + droppedFrames) * 100`), renders vertical rose dropout markers directly on the oscilloscope timeline, and breaks trace interpolation across gaps (`frame.droppedBefore`).

### Live Oscilloscope Rendering
- Renders on a DPR-scaled HTML5 `<canvas>` with configurable `5s`, `10s`, and `20s` rolling time windows.
- **Auto-Scale Mode:** Dynamically computes Y-axis bounds across visible channels with a 12% vertical margin (plus zero-baseline dashed reference when spanning negative and positive values); toggleable to manual `Y Min / Y Max` bounds.
- **Freeze View:** Snapshots the active frame buffer for static waveform inspection without halting background serial ingestion.

---

## 4. Control Loop & AI Diagnostic Pipeline

### Discrete PID & Threshold Formulation
`ControlLoopEngine` (`src/engine/controlLoop.ts`) executes on every incoming frame for the selected Process Variable (PV) channel (e.g., `line_err`, `dist_cm`, `pitch_deg`):

$$e(t) = r - y(t)$$

$$u_{\text{raw}}(t) = K_p \, e(t) + K_i \, I(t) + K_d \, D_f(t)$$

- **`Kp` (Reaction Speed / Proportional):** Scales immediate restoring effort proportional to tracking error. Excessive `Kp` with low `Kd` induces ringing and sustained overshoot.
- **`Ki` (Steady Drift Fix / Integral):** Accumulates $I_k = I_{k-1} + e_k \Delta t$ to eliminate constant load bias (such as track crosswind or asymmetric motor drag).
- **`Kd` (Smooth Braking / Filtered Derivative):** Applies an exponential low-pass filter (`derivativeFilterAlpha`, $\alpha \in [0.05, 1.0]$) before multiplying by `Kd` to damp rapid swings without amplifying high-frequency sensor noise:
  $$D_{f,k} = \alpha \frac{e_k - e_{k-1}}{\Delta t} + (1 - \alpha) D_{f,k-1}$$
- **Conditional Anti-Windup & Clamping:** Output $u(t)$ is clamped to `[outputMin, outputMax]` (default `-100..+100`). When anti-windup is enabled, integration pauses whenever the tentative output is saturated and the error pushes further into saturation.
- **Retune Responsiveness (`onGainsChanged`):** Modifying `Kp`, `Ki`, `Kd`, or `setpoint` (manually or via 1-click Apply) attenuates accumulated integral windup and trims stale pre-tune samples so stability metrics evaluate the new tuning within ~1–2 seconds.
- **Hysteresis Threshold Mode:** Optional bang-bang controller switching between `outputMax` below `thresholdLow` and `outputMin` above `thresholdHigh`.

### Stability Classification & Fault Evaluation
Evaluated over a responsive 3-second sliding window (~75 samples at 25 Hz) with a recent ~1.4-second tail (~35 samples) and a noise-immune deadband (`settleBand = max(|setpoint| * 0.05, 2.2)`):

| Metric | Definition | Trigger Threshold |
| --- | --- | --- |
| **Overshoot %** | Peak excursion past setpoint scaled by step span (zeroed inside `settleBand`) | `> 20%` flags `underdamped` |
| **Settling Time** | Elapsed seconds until signal stays within `±settleBand` | `null` (`Unsettled`) flags warning |
| **Steady-State Error** | Mean error over the final 25% tail | `|err| > 2.5` indicates steady bias |
| **Oscillation Index** | `0–100` score from genuine deadband-crossing sign reversals & swing amplitude | `>= 42` flags `oscillating` |
| **Saturation %** | Percentage of recent samples clamped at `outputMin` or `outputMax` | `> 40%` flags `saturated` |

Guided scenarios in `QuickDemoBar` stress-test these detectors in one click:
- **Wobbly Line Robot:** Closed-loop `line-array` with aggressive `Kp = 9.5, Ki = 3.1, Kd = 0.0` and load disturbance → sustains high oscillation (`~74/100`) and overshoot (`~43%`).
- **Glitchy Sonar Sensor:** `sonar-obstacle` with `48%` noise, `14%` packet dropout, and `12%` multipath spikes → surfaces dropout markers and noisy-signal warnings.
- **Custom Unknown Board (`Other`):** Streams mixed raw `key:value` frames (`dist:28.4, temp:36.2, err:-9, pwm:165`) to showcase zero-setup channel discovery and closed-loop tracking convergence.

### Gemini AI & Offline Heuristic Diagnostic Pipeline
When the user clicks **Fix with AI** or **Diagnose with Gemini**:

1. **Snapshot Assembly (`buildTelemetryPromptPayload`):** Serializes the active board profile (`voltageRef`, `adcResolutionBits`, `baudRate`, custom `boardNotes`), source mode, `streamHealth`, per-channel statistics, `controlConfig`, `stabilityMetrics`, the latest 8 raw serial lines, optional user symptom note, and optional base64 breadboard/wiring photo (`inlineData`).
2. **Structured Inference (`gemini-3.5-flash-lite`):** Calls `ai.models.generateContent()` with `responseMimeType: "application/json"`, `temperature: 0.25`, and a strict `Schema` enforcing:
   - `overallHealth` (`healthy | warning | critical`)
   - `summary` & `boardSpecificNotes`
   - `rootCauses[]` (`title`, `category`, `confidence` 0–100, `evidence`)
   - `actionSteps[]` (`priority`, `type`, `title`, `details`)
   - `suggestedPid` (`kp`, `ki`, `kd`, `rationale`) calibrated to the bench controller's actuation bounds and damping dynamics.
3. **Offline Heuristic Fallback (`runLocalHeuristicDiagnosis`):** Provides instant deterministic rule-based root-cause analysis and stabilizing PID patches (`oscillating`, `saturated`, `underdamped`, steady-state error, dropouts, and high sensor noise) when no API key is configured or offline.
4. **1-Click Stabilization (`Apply PID Gains`):** Synchronously updates `controlConfig`, resets integrator state, clears simulated fault noise/dropouts if active, and lets the user observe convergence directly on the live oscilloscope and **What's Happening Right Now** health banner.

---

## 5. Local Setup, Deployment & Usage Guide

### Prerequisites
- **Node.js 18+** and **npm**
- **Chromium-based browser** (Google Chrome, Microsoft Edge, or Opera) for live Web Serial API access
- Optional: **Firebase CLI** (`npm install -g firebase-tools`) for Hosting deployment

### 1. Local Installation & Development
```bash
# Clone the repository
git clone https://github.com/Lowercrown1/sensor-bench.git
cd sensor-bench

# Install dependencies
npm install

# Configure environment variables
cp .env.example .env
```

Edit `.env` to add your Gemini API key (and optional Firebase config; if omitted, SensorBench Studio automatically runs in offline `localStorage` mode):

```env
VITE_GEMINI_API_KEY=your_gemini_api_key_here

# Optional Firebase Auth & Firestore config
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

Start the local dev server:
```bash
npm run dev
```
Open `http://localhost:5173` in Chrome or Edge.

### 2. Connecting an Arduino + 8-Way IR Sensor Over Web Serial

1. **Upload an Arduino Telemetry Sketch (`9600` baud):**
   ```cpp
   // Example 8-channel analog IR array (A0..A7 on Arduino Nano) + computed line_err
   const int irPins[8] = {A0, A1, A2, A3, A4, A5, A6, A7};
   const int weights[8] = {-35, -25, -15, -5, 5, 15, 25, 35};

   void setup() {
     Serial.begin(9600);
   }

   void loop() {
     long weightedSum = 0;
     long total = 0;
     for (int i = 0; i < 8; i++) {
       int val = analogRead(irPins[i]);
       weightedSum += (long)val * weights[i];
       total += val;
       Serial.print("A");
       Serial.print(i + 1);
       Serial.print(":");
       Serial.print(val);
       Serial.print(" ");
     }
     float lineErr = (total > 0) ? ((float)weightedSum / total) : 0.0;
     Serial.print("line_err:");
     Serial.println(lineErr, 2);
     delay(40); // ~25 Hz telemetry
   }
   ```
   *(Close the Arduino IDE Serial Monitor before connecting in the browser so the COM port is free.)*

2. **Connect in SensorBench Studio:**
   - Select **Arduino Nano (5V)** (or **Other / Custom** for arbitrary boards).
   - Switch from **Built-In Simulator** to **Live Web Serial**.
   - Click **Connect Serial Port (9600 baud)** and select your Arduino's COM/USB port.
   - SensorBench Studio automatically syncs past startup bytes, replaces unused placeholder channels, auto-discovers `A1`–`A8` and `line_err`, and renders live traces on the oscilloscope.
3. **Optional — Enable Digital to Analog Plant (HIL Mode):**
   - While connected (`USB CONNECTED · LIVE SERIAL`), toggle **Digital to Analog Plant: ON** to run closed-loop virtual plant physics and fault scenarios alongside your active USB connection (badged **`DIGITAL TO ANALOG PLANT`**).
4. **Diagnose & Tune:**
   - Click **Fix with AI** in the health banner (or **Diagnose with Gemini** in the Diagnostics panel), optionally attach a wiring photo, and click **Apply PID Gains** to stabilize the loop.
   - Save your tuned session in the **Runs & Presets Vault** or export raw telemetry as CSV/JSON.

### 3. Production Typecheck, Build & Firebase Hosting Deployment
```bash
# Strict TypeScript typecheck (must pass with zero errors)
npx tsc --noEmit

# Production TypeScript project build + Vite bundle
npm run build

# Deploy dist/ to Firebase Hosting (sensorbench-ist)
firebase deploy --only hosting
```

Live production deployment: **https://sensorbench-ist.web.app**
