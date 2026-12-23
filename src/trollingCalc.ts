// Shared Trolling Motor Battery & Bow Wiring Calculator Engine.
// Uses Minn Kota / Garmin Force / Lowrance Recon amp draw tables + shared ABYC dcWire.ts sizing.

import { sizeDcCircuit } from './dcWire.ts';
import type { SizingResult } from './dcWire.ts';

export type TrollingVoltage = 12 | 24 | 36;

export interface TrollingInput {
  thrustLb: number; // e.g. 45, 55, 80, 112
  voltage: TrollingVoltage;
  maxAmps: number; // full-throttle continuous amp draw (e.g. 52A for 55lb, 56A for 80lb, 52A for 112lb)
  hours: number; // hours on the water
  dutyPct: number; // average PWM throttle duty % (18 calm, 30 moderate, 42 troll, 48 heavy wind)
  reservePct: number; // safety margin left at boat ramp (default 20%)
  oneWayFt: number; // battery-to-bow plug one-way cable distance in feet
}

export interface TrollingResult {
  input: TrollingInput;
  nominalV: number;
  avgAmps: number;
  tripBurnAh: number;
  minBankAh: number;
  recommendedAh: number;
  usableWh: number;
  usedPctOfRec: number;
  reservePctOfRec: number;
  minBmsAmps: number;
  breakerAmps: number;
  breakerVoltageNote: string;
  wire: SizingResult;
  voltageMismatchWarning: string | null;
}

export const TROLLING_PRESETS = [
  { id: '30-45', label: '30–45 lb (Kayak / Jon)', thrustLb: 45, voltage: 12 as TrollingVoltage, maxAmps: 42 },
  { id: '55', label: '55 lb (14–17 ft Skiff)', thrustLb: 55, voltage: 12 as TrollingVoltage, maxAmps: 50 },
  { id: '80', label: '80 lb (17–20 ft Bass)', thrustLb: 80, voltage: 24 as TrollingVoltage, maxAmps: 56 },
  { id: '112', label: '112 lb (Heavy / Offshore)', thrustLb: 112, voltage: 36 as TrollingVoltage, maxAmps: 52 },
] as const;

function pickStandardBankAh(minAh: number, v: TrollingVoltage, maxAmps: number): number {
  const tiers = v === 12 ? [50, 100, 140, 200, 300] : v === 24 ? [50, 100, 150, 200] : [50, 60, 100, 150];
  let rec = tiers.find((t) => t >= minAh) ?? tiers[tiers.length - 1];
  // Avoid 50Ah mini packs with strict 50A BMS on >=50A 12V motors
  if (v === 12 && maxAmps >= 50 && rec < 100) rec = 100;
  return rec;
}

export function calculateTrollingBank(input: TrollingInput): TrollingResult {
  const nominalV = input.voltage === 12 ? 12.8 : input.voltage === 24 ? 25.6 : 38.4;
  const avgAmps = Number((input.maxAmps * (input.dutyPct / 100)).toFixed(1));
  const tripBurnAh = Math.round(avgAmps * input.hours);
  const usableFactor = Math.max(0.5, 1 - input.reservePct / 100);
  const minBankAh = Math.ceil((avgAmps * input.hours) / usableFactor);
  const recommendedAh = pickStandardBankAh(minBankAh, input.voltage, input.maxAmps);
  const usableWh = Math.round(recommendedAh * nominalV * 0.9);
  const usedPctOfRec = Math.min(100, Math.round((tripBurnAh / recommendedAh) * 100));
  const reservePctOfRec = Math.max(0, 100 - usedPctOfRec);

  const minBmsAmps = input.maxAmps >= 50 ? 100 : 60;
  // Minn Kota Fortrex p. 26 specifies 60A manual breaker for 55lb/80lb/112lb (50A for <=45lb)
  const breakerAmps = input.maxAmps <= 42 ? 50 : 60;
  const breakerVoltageNote =
    input.voltage === 36
      ? 'Verify breaker is rated >= 48V DC (a 36V LiFePO4 pack charges to 43.8V, exceeding 32V automotive breakers).'
      : 'Use an ignition-protected manual-reset marine breaker (e.g., Blue Sea 187-Series or Minn Kota MKR-27) within 7 in. of (+).';

  // Size pure-copper bow wire using shared ABYC E-11 dcWire.ts (<= 3% voltage drop at full throttle)
  const wire = sizeDcCircuit({
    amps: input.maxAmps,
    systemV: input.voltage,
    oneWayFt: input.oneWayFt,
    maxDropPct: 3,
    insulation: 105,
    fuseFactor: breakerAmps / input.maxAmps,
  });

  let voltageMismatchWarning: string | null = null;
  if (input.thrustLb >= 100 && input.voltage < 36) {
    voltageMismatchWarning = `Most ${input.thrustLb} lb thrust trolling motors require a 36V system (confirm your motor label before wiring at ${input.voltage}V).`;
  } else if (input.thrustLb >= 70 && input.thrustLb < 95 && input.voltage === 12) {
    voltageMismatchWarning = `Most ${input.thrustLb} lb thrust trolling motors are 24V units rather than 12V.`;
  }

  return {
    input,
    nominalV,
    avgAmps,
    tripBurnAh,
    minBankAh,
    recommendedAh,
    usableWh,
    usedPctOfRec,
    reservePctOfRec,
    minBmsAmps,
    breakerAmps,
    breakerVoltageNote,
    wire,
    voltageMismatchWarning,
  };
}
