# SensorBench Studio

Real-time multi-sensor telemetry inspection, interactive PID / threshold control-loop tuning, and Gemini 3.5 Flash root-cause diagnostics built with TypeScript, React, Vite, and Tailwind CSS for the BuilderSpace Challenge.

## Modular Architecture

- `src/types/telemetry.ts` — Board profiles (`Arduino Nano (5V)`, `ESP32 (3.3V)`, `Other (Generic / Custom)`), channel definitions, telemetry frames, control-loop configs, and structured Gemini diagnostic schemas.
- `src/engine/serialAndSimEngine.ts` — Chromium Web Serial manager, universal `"Other"` line parser (CSV, whitespace, `key:value`, JSON, and mixed debug lines with auto-channel discovery), and built-in physics multi-sensor simulator (`Multi-Channel Line Array`, `Sonar Distance / Obstacle`, `IMU Tilt / Rate`).
- `src/engine/controlLoop.ts` — PID & hysteresis threshold controller with anti-windup, derivative low-pass filter, clamping, and real-time stability metrics (overshoot %, settling time, steady-state error, oscillation index, saturation %).
- `src/services/geminiService.ts` — `@google/genai` (`gemini-2.5-flash`) structured JSON diagnostics with `responseSchema` and optional multimodal wiring photo analysis, plus an explicit offline heuristic check.
- `src/services/firebaseService.ts` — Firebase Auth + Firestore save/load for runs & PID presets with automatic, zero-error `localStorage` fallback when Firebase env vars aren't configured.
- `src/components/ChallengeExtensionSlot.tsx` — Isolated extension mount wired to live telemetry, control-loop patches, and parser hooks for event-day challenge features.

## Quick Start

1. Install dependencies (requires Node.js 18+):
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and add `VITE_GEMINI_API_KEY` (and optional `VITE_FIREBASE_*` keys):
   ```bash
   cp .env.example .env
   ```
3. Run the local dev server:
   ```bash
   npm run dev
   ```
4. Build for production / Firebase Hosting:
   ```bash
   npm run build
   firebase deploy --only hosting
   ```
