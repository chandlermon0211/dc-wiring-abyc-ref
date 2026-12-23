// Shared DC wire & fuse sizing math used by the Wire Gauge tool and worked examples in posts.
// Ampacity values: ABYC E-11 Table VI-A style "allowable amperage of conductors", outside engine spaces,
// for 75°C / 90°C / 105°C insulation. Inside-engine-space and bundling factors follow the same standard.
// Voltage drop: ABYC circular-mil formula CM = K x I x L / E with K = 10.75 (copper).

export type InsulationRating = 75 | 90 | 105;
export type WireLocation = 'outside' | 'engine';
export type BundleSize = 1 | 3 | 6 | 24;

export interface WireRow {
  awg: string;
  circularMils: number;
  mm2: number;
  ampacity: Record<InsulationRating, number>;
}

export const WIRE_TABLE: WireRow[] = [
  { awg: '18 AWG', circularMils: 1620, mm2: 0.82, ampacity: { 75: 10, 90: 20, 105: 20 } },
  { awg: '16 AWG', circularMils: 2580, mm2: 1.31, ampacity: { 75: 15, 90: 25, 105: 25 } },
  { awg: '14 AWG', circularMils: 4110, mm2: 2.08, ampacity: { 75: 20, 90: 30, 105: 35 } },
  { awg: '12 AWG', circularMils: 6530, mm2: 3.31, ampacity: { 75: 25, 90: 40, 105: 45 } },
  { awg: '10 AWG', circularMils: 10380, mm2: 5.26, ampacity: { 75: 40, 90: 55, 105: 60 } },
  { awg: '8 AWG', circularMils: 16510, mm2: 8.37, ampacity: { 75: 65, 90: 70, 105: 80 } },
  { awg: '6 AWG', circularMils: 26240, mm2: 13.3, ampacity: { 75: 95, 90: 100, 105: 120 } },
  { awg: '4 AWG', circularMils: 41740, mm2: 21.2, ampacity: { 75: 125, 90: 135, 105: 160 } },
  { awg: '2 AWG', circularMils: 66360, mm2: 33.6, ampacity: { 75: 170, 90: 180, 105: 210 } },
  { awg: '1 AWG', circularMils: 83690, mm2: 42.4, ampacity: { 75: 195, 90: 210, 105: 245 } },
  { awg: '1/0 AWG', circularMils: 105600, mm2: 53.5, ampacity: { 75: 230, 90: 245, 105: 285 } },
  { awg: '2/0 AWG', circularMils: 133100, mm2: 67.4, ampacity: { 75: 265, 90: 285, 105: 330 } },
  { awg: '3/0 AWG', circularMils: 167800, mm2: 85.0, ampacity: { 75: 310, 90: 330, 105: 385 } },
  { awg: '4/0 AWG', circularMils: 211600, mm2: 107.2, ampacity: { 75: 360, 90: 385, 105: 445 } },
];

export const ENGINE_SPACE_FACTOR: Record<InsulationRating, number> = { 75: 0.75, 90: 0.82, 105: 0.86 };
export const BUNDLE_FACTOR: Record<BundleSize, number> = { 1: 1, 3: 0.7, 6: 0.6, 24: 0.5 };
export const METRIC_SIZES_MM2 = [0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150];
export const STANDARD_FUSES = [
  1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250, 300, 350,
  400, 450, 500,
];

const K_COPPER = 10.75; // ohm-circular-mil per foot (ABYC E-11)
const ALPHA_COPPER = 0.00393; // per °C
const K_REFERENCE_C = 25;
export const FT_PER_M = 3.28084;

export interface SizingInput {
  amps: number;
  systemV: number; // nominal system voltage used for % drop (12, 24, 36, 48)
  oneWayFt: number;
  maxDropPct?: number; // 3 critical, 10 non-critical
  insulation?: InsulationRating;
  location?: WireLocation;
  bundle?: BundleSize;
  conductorTempC?: number;
  fuseFactor?: number; // continuous-load headroom, default 1.25
}

export interface GaugeCheck {
  row: WireRow;
  ampacity: number; // derated
  dropV: number;
  dropPct: number;
  ampacityOk: boolean;
  dropOk: boolean;
  pass: boolean;
}

export interface SizingResult {
  input: Required<SizingInput>;
  fuseA: number;
  checks: GaugeCheck[];
  chosenIndex: number; // index into WIRE_TABLE / checks
  chosen: GaugeCheck;
  overLimit: boolean; // nothing up to 4/0 passes
  requiredCircularMils: number;
  metricMm2: number;
}

export function ohmsPerFoot(row: WireRow, conductorTempC = K_REFERENCE_C): number {
  return (K_COPPER / row.circularMils) * (1 + ALPHA_COPPER * (conductorTempC - K_REFERENCE_C));
}

export function pickStandardFuse(minAmps: number): number {
  return STANDARD_FUSES.find((f) => f >= minAmps - 1e-9) ?? STANDARD_FUSES[STANDARD_FUSES.length - 1];
}

export function inverterDcAmps(watts: number, systemV: number, efficiency = 0.88): number {
  // Worst case current at a loaded LiFePO4 bank sitting near its nominal-low (12.0V / 24.0V / 48.0V).
  return watts / (systemV * efficiency);
}

export function sizeDcCircuit(raw: SizingInput): SizingResult {
  const input: Required<SizingInput> = {
    maxDropPct: 3,
    insulation: 105,
    location: 'outside',
    bundle: 1,
    conductorTempC: K_REFERENCE_C,
    fuseFactor: 1.25,
    ...raw,
  };
  const { amps, systemV, oneWayFt, maxDropPct, insulation, location, bundle, conductorTempC, fuseFactor } = input;
  const fuseA = pickStandardFuse(amps * fuseFactor);
  const derate = (location === 'engine' ? ENGINE_SPACE_FACTOR[insulation] : 1) * BUNDLE_FACTOR[bundle];
  const roundTripFt = oneWayFt * 2;
  const maxDropV = (systemV * maxDropPct) / 100;

  const checks: GaugeCheck[] = WIRE_TABLE.map((row) => {
    const ampacity = Math.floor(row.ampacity[insulation] * derate);
    const dropV = amps * roundTripFt * ohmsPerFoot(row, conductorTempC);
    const dropPct = (dropV / systemV) * 100;
    const ampacityOk = ampacity >= fuseA;
    const dropOk = dropV <= maxDropV + 1e-9;
    return { row, ampacity, dropV, dropPct, ampacityOk, dropOk, pass: ampacityOk && dropOk };
  });

  let chosenIndex = checks.findIndex((c) => c.pass);
  const overLimit = chosenIndex === -1;
  if (overLimit) chosenIndex = checks.length - 1;
  const chosen = checks[chosenIndex];

  const tempFactor = 1 + ALPHA_COPPER * (conductorTempC - K_REFERENCE_C);
  const requiredCircularMils = maxDropV > 0 ? (K_COPPER * tempFactor * amps * roundTripFt) / maxDropV : 0;
  const metricMm2 = METRIC_SIZES_MM2.find((m) => m >= chosen.row.mm2) ?? METRIC_SIZES_MM2[METRIC_SIZES_MM2.length - 1];

  return { input, fuseA, checks, chosenIndex, chosen, overLimit, requiredCircularMils, metricMm2 };
}

export interface FuseAdvice {
  short: string;
  type: string;
  note: string;
}

export function adviseFuse(fuseA: number, systemV: number, isInverterMain: boolean, inverterWatts = 0): FuseAdvice {
  if (systemV >= 36) {
    if (fuseA <= 60) {
      return {
        short: '60V-rated',
        type: 'Branch fuse or breaker with a DC rating of at least 60V (80V-rated blade/MIDI or a 48V-listed DC breaker)',
        note: 'A 48V LiFePO4 bank charges to roughly 56–58.4V. Ordinary 32V blade, ANL, and MEGA fuses are not rated to break that arc. Check the DC voltage rating printed on the fuse and holder.',
      };
    }
    return {
      short: 'Class-T',
      type: 'Class-T fuse (125V/160V DC, 20,000A interrupt rating)',
      note: 'At 48V, use a Class-T fuse and holder within 7 inches of the bank positive. Most MRBF, ANL, and MEGA fuses are only rated to 32V or 58V with a low interrupt rating at that voltage.',
    };
  }
  if (fuseA <= 30) {
    return {
      short: 'ATC/ATO',
      type: 'ATC/ATO blade fuse in a fused distribution block',
      note: 'Land this circuit on a fused distribution block (for example a Blue Sea ST Blade block) that is itself protected by the main battery fuse. Fuse at the source end of the positive conductor.',
    };
  }
  if (fuseA >= 225 || (isInverterMain && systemV === 12 && inverterWatts >= 2000)) {
    return {
      short: 'Class-T',
      type: 'Class-T fuse (20,000A interrupt rating)',
      note: 'LiFePO4 banks can deliver several thousand amps into a dead short. A Class-T fuse is the safe choice for large inverter feeds and main bank protection. Mount it within 7 inches of the positive post or main busbar.',
    };
  }
  return {
    short: 'MRBF',
    type: 'MRBF terminal fuse (10,000A at 14V) or a quality ANL/MEGA fuse',
    note: 'An MRBF terminal fuse bolts straight onto the battery post, so no extra unprotected jumper is needed. Interrupt rating drops at higher voltage (10,000A at 14V, 2,000A at 58V), so step up to Class-T on large 24V banks.',
  };
}
