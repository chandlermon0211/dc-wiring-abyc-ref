// Shared LiFePO4 Charger & Alternator Compatibility + Charge-Rate / Wire Engine.
// Cross-references Victron LiFePO4 Smart datasheet (p. 2: 14.0-14.4V charge, 13.5V float, +5C floor),
// Cyrix-ct ACR timing, Orion XS / Orion-Tr DC-DC guidelines, and shared ABYC dcWire.ts math.

import { sizeDcCircuit, adviseFuse } from './dcWire.ts';
import type { SizingResult, FuseAdvice } from './dcWire.ts';

export type ChargerSource = 'rv-converter' | 'outboard' | 'truck-alt' | 'smart' | 'trickle';
export type BmsType = 'standard' | 'lowtemp' | 'heated';
export type ChargerBankV = 12 | 24 | 48;

export interface ChargerCheckInput {
  source: ChargerSource;
  bms: BmsType;
  bankV: ChargerBankV;
  bankAh: number;
  chargerAmps: number; // output charge current in amps (e.g., 10, 20, 30, 40, 50)
  oneWayFt: number; // charger-to-battery one-way cable distance in feet
}

export interface ChargerCheckResult {
  input: ChargerCheckInput;
  safe: boolean;
  cRate: number; // chargerAmps / bankAh (ideal LiFePO4 0.2C-0.5C)
  cRateStatus: 'slow' | 'ideal' | 'high';
  hoursFrom20To100: number;
  targetAbsorbV: string;
  targetFloatV: string;
  heaterPadWarning: string | null;
  wire: SizingResult;
  fuse: FuseAdvice;
  verdictTag: string;
  headline: string;
  srcBox: string;
  outV: string;
  socCap: string;
  midBadge: string;
  lead: string;
  coldNote: string;
  fix: string;
  rows: [string, string][];
}

export function evaluateChargerSetup(input: ChargerCheckInput): ChargerCheckResult {
  const mult = input.bankV === 12 ? 1 : input.bankV === 24 ? 2 : 4;
  const targetAbsorbV = `${(14.2 * mult).toFixed(1)}V–${(14.4 * mult).toFixed(1)}V`;
  const targetFloatV = `${(13.5 * mult).toFixed(1)}V`;

  const cRate = Number((input.chargerAmps / Math.max(10, input.bankAh)).toFixed(2));
  const cRateStatus: ChargerCheckResult['cRateStatus'] =
    cRate > 0.5 ? 'high' : cRate < 0.1 ? 'slow' : 'ideal';
  const hoursFrom20To100 = Number(((input.bankAh * 0.8) / Math.max(1, input.chargerAmps)).toFixed(1));

  // Self-heating pads generally need >= 8A-10A to power internal heating elements cleanly
  const heaterPadWarning =
    input.bms === 'heated' && input.chargerAmps < 10
      ? `Self-heating LiFePO4 pads typically draw 6A–10A before cell charging begins. A ${input.chargerAmps}A charger may cycle slowly or fail to trigger the heating element in deep winter.`
      : null;

  // Size charger-to-battery wire & fuse via shared ABYC E-11 dcWire.ts
  const wire = sizeDcCircuit({
    amps: Math.max(5, input.chargerAmps),
    systemV: input.bankV,
    oneWayFt: input.oneWayFt,
    maxDropPct: 3,
    insulation: 105,
  });
  const fuse = adviseFuse(wire.fuseA, input.bankV, false, 0);

  const isAlt = input.source === 'outboard' || input.source === 'truck-alt';
  let coldNote: string;
  if (input.bms === 'standard') {
    coldNote =
      'No Low-Temp Cutoff Warning: A standard BMS will accept charge below 32°F (0°C) and permanently plate metallic lithium onto the cells. Never charge in freezing weather unless cells are warmed above 40°F.';
  } else if (input.bms === 'lowtemp') {
    coldNote = isAlt
      ? 'Low-Temp BMS + Direct Alternator Risk: Below ~32°F (0°C), the BMS snaps open to block charging. Without a starter AGM buffer + DC-DC charger, that sudden load-dump can spike alternator diodes.'
      : 'Low-Temp Cutoff Active: Below ~32°F (0°C), the BMS safely blocks incoming charge while allowing normal discharge down to -4°F (-20°C). Charging resumes automatically above ~41°F (+5°C).';
  } else {
    coldNote =
      heaterPadWarning ??
      `Self-Heating BMS Ready: At ${input.chargerAmps}A input, freezing-morning current warms the internal heating pads first, then automatically switches to cell charging once core temp passes ~41°F (+5°C).`;
  }

  let safe = false;
  let verdictTag = '';
  let headline = '';
  let srcBox = '';
  let outV = '';
  let socCap = '';
  let midBadge = '';
  let lead = '';
  let fix = '';
  let rows: [string, string][] = [];

  if (input.source === 'rv-converter') {
    verdictTag = 'Conditional / Chronic Undercharge Verdict:';
    headline = `Safe Short-Term, Yet Stalls Around 75%–80% on ${input.bankV}V Bank`;
    srcBox = `${(13.6 * mult).toFixed(1)}V Converter`;
    outV = `${(13.6 * mult).toFixed(1)}V Fixed`;
    socCap = '~75% Stall';
    midBadge = 'Add LiFePO4 Conv / Solar';
    lead = `Older single-stage ${(13.6 * mult).toFixed(1)}V RV converters rarely switch into ${targetAbsorbV} lithium absorption. They will not harm cells on a weekend plug-in (provided equalization is absent), yet they undercharge by 20%–25% and never reach the cell-balancing knee.`;
    fix = `Upgrade to a dedicated ${targetAbsorbV} LiFePO4 RV converter (e.g., Progressive Dynamics PD9160ALV on 12V) or let rooftop MPPT solar finish the top-off.`;
    rows = [
      ['Verdict', 'Will not harm cells, undercharges 20%–25%'],
      ['Target LiFePO4 Profile', `${targetAbsorbV} absorption · ${targetFloatV} float`],
      ['Charge Rate & Time (20→100%)', `${input.chargerAmps}A (${cRate}C) · ~${hoursFrom20To100} hrs`],
      ['Charger-to-Bank Wire & Fuse', `${wire.chosen.row.awg} (${wire.metricMm2} mm²) + ${wire.fuseA}A ${fuse.short} fuse`],
    ];
  } else if (input.source === 'outboard') {
    verdictTag = 'High Risk — Stator / Alternator Burnout Warning:';
    headline = 'Do NOT Wire House or Trolling LiFePO4 Directly to Outboard';
    srcBox = 'Outboard Stator';
    outV = 'Unbuffered';
    socCap = 'Diode Risk';
    midBadge = 'Keep AGM + DC-DC';
    lead =
      'Outboard stators and small marine alternators rely on lead-acid internal resistance. Direct lithium hookups overheat coils at trolling RPM and blow rectifiers if the BMS snaps open at 100% full or cold cutoff.';
    fix = `Keep an AGM cranking battery on the engine leads and charge your ${input.bankV}V ${input.bankAh}Ah LiFePO4 bank through an isolated marine DC-DC charger (${Math.min(input.chargerAmps, 30)}A) wired with ${wire.chosen.row.awg} copper and ${wire.fuseA}A fuses at both ends.`;
    rows = [
      ['Verdict', 'Unsafe Direct — Stator/rectifier burnout risk'],
      ['Root Cause #1', 'Low resistance pulls max amps at slow cooling RPM'],
      ['Root Cause #2', 'BMS full/cold disconnect creates load-dump spike'],
      ['Recommended DC-DC Wire', `${wire.chosen.row.awg} (${wire.metricMm2} mm²) + dual ${wire.fuseA}A ${fuse.short} fuses`],
    ];
  } else if (input.source === 'truck-alt') {
    verdictTag = 'Alternator Overload & VSR Latch Warning:';
    headline = 'Skip Dumb VSR/ACR Relays — Use an Isolated DC-DC Charger';
    srcBox = 'Truck Alternator';
    outV = 'Direct / VSR';
    socCap = 'Idle Heat';
    midBadge = `Use ${input.chargerAmps}A DC-DC`;
    lead = `A direct cable or voltage-sensing relay (ACR/VSR stays closed above 12.8V — below LiFePO4's 13.2V resting voltage!) lets a ${input.bankAh}Ah lithium bank pull heavy current at stoplight idle, overheating stock alternators, while skinny 7-pin trailer wire barely trickles 4A.`;
    fix = `Install a current-limited ${input.chargerAmps}A DC-DC charger (such as Victron Orion XS or Orion-Tr Smart) wired with ${wire.chosen.row.awg} copper (${wire.chosen.dropPct.toFixed(2)}% drop over ${input.oneWayFt} ft one-way) and ${wire.fuseA}A fuses near both starter and house banks.`;
    rows = [
      ['Verdict', 'Unsafe on VSR/direct · Too weak on 7-pin plug'],
      ['VSR/ACR Mismatch', 'Cyrix/ACR holds closed >12.8V vs 13.2V LFP rest'],
      ['Charge Rate & Time (20→100%)', `${input.chargerAmps}A (${cRate}C) · ~${hoursFrom20To100} hrs driving`],
      ['DC-DC Cable & Dual Fuses', `${wire.chosen.row.awg} (${wire.metricMm2} mm²) + 2× ${wire.fuseA}A ${fuse.short} fuses`],
    ];
  } else if (input.source === 'smart') {
    safe = input.bms !== 'standard' && !heaterPadWarning && cRateStatus !== 'high';
    verdictTag =
      input.bms === 'standard'
        ? 'Safe Above 32°F (0°C) Only:'
        : cRateStatus === 'high'
          ? 'Verify Max Charge Rate (Over 0.5C):'
          : heaterPadWarning
            ? 'Low Current for Self-Heating Pads:'
            : 'Compatible & Verified Safe Setup:';
    headline = `Safe — Lock Smart Charger on ${input.bankV}V LiFePO4 (${targetAbsorbV}) Mode`;
    srcBox = 'Smart Li Mode';
    outV = targetAbsorbV;
    socCap = '100% Full';
    midBadge = safe ? 'Clean CC/CV Match' : 'Check Note Below';
    lead = `A dedicated ${input.bankV}V LiFePO4 smart charger at ${input.chargerAmps}A (${cRate}C on ${input.bankAh}Ah) delivers a clean CC/CV curve with zero desulfation pulses, taking roughly ${hoursFrom20To100} hours from 20% to 100% SoC.`;
    fix =
      heaterPadWarning ??
      (cRateStatus === 'high'
        ? `At ${input.chargerAmps}A (${cRate}C), confirm your ${input.bankAh}Ah battery datasheet allows >0.5C continuous charging (Victron LiFePO4 Smart recommends <=0.5C for maximum cycle life).`
        : `Confirm mode stays locked on ${input.bankV}V LiFePO4 after AC power blips, and wire hardwired chargers with ${wire.chosen.row.awg} copper and a ${wire.fuseA}A ${fuse.short} fuse.`);
    rows = [
      ['Verdict', safe ? '100% Compatible on LiFePO4 profile' : 'Compatible with condition noted below'],
      ['Target Charge / Float', `${targetAbsorbV} CC/CV · ${targetFloatV} float (0V eq.)`],
      ['Charge Rate & 20→100% Time', `${input.chargerAmps}A (${cRate}C — ${cRateStatus}) · ~${hoursFrom20To100} hrs`],
      ['Hardwired Cable & Fuse', `${wire.chosen.row.awg} (${wire.metricMm2} mm²) + ${wire.fuseA}A ${fuse.short} fuse`],
    ];
  } else {
    verdictTag = 'Not Recommended — Desulfation Pulse & Float Risk:';
    headline = 'Unplug Legacy Lead-Acid Float / Desulfating Tenders';
    srcBox = 'Float Tender';
    outV = `${(15.5 * mult).toFixed(1)}V Pulse`;
    socCap = 'Trips OVP';
    midBadge = 'Store 50% Unplugged';
    lead = `Automatic lead-acid maintainers run periodic ${(15.5 * mult).toFixed(1)}V+ desulfation pulses that slam LiFePO4 over-voltage protection shut, and pinning lithium at 100% all winter accelerates calendar aging (Victron LFP Smart p. 1 recommends partial-charge storage).`;
    fix =
      'Skip winter trickle tenders completely: bring the bank to 50%–60% SoC, switch off the main disconnect so zero parasitic loads remain, and leave it unplugged until spring.';
    rows = [
      ['Verdict', 'Avoid — Desulfation spikes trip BMS OVP'],
      ['Over-Voltage Hazard', `Pulses exceed ${(14.6 * mult).toFixed(1)}V–${(15.0 * mult).toFixed(1)}V BMS limit`],
      ['Approved Winter Storage', '50%–60% SoC, Master Switch OFF, Unplugged'],
      ['Self-Discharge Rate', '~2%–3% per month (holds 6+ months safely)'],
    ];
  }

  return {
    input,
    safe,
    cRate,
    cRateStatus,
    hoursFrom20To100,
    targetAbsorbV,
    targetFloatV,
    heaterPadWarning,
    wire,
    fuse,
    verdictTag,
    headline,
    srcBox,
    outV,
    socCap,
    midBadge,
    lead,
    coldNote,
    fix,
    rows,
  };
}
