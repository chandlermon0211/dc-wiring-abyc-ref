// Shared Off-Grid Solar Array, Cold-Weather Voc & MPPT Sizing Engine.
// Uses Victron SmartSolar / NEC 690.7 cold-temperature Voc correction and shared ABYC dcWire.ts math.

import { sizeDcCircuit, adviseFuse } from './dcWire.ts';
import type { SizingResult, FuseAdvice } from './dcWire.ts';

export type SolarBankV = 12 | 24 | 48;

export interface SolarInput {
  bankV: SolarBankV;
  bankAh: number;
  dailyUsagePct: number; // e.g. 50 means 50% of bank per day
  dailyWhOverride?: number; // optional direct Wh/day target (> 0 overrides bankAh * usage)
  sunHours: number; // peak sun hours / day
  derateFactor: number; // e.g. 0.78 flat RV roof, 0.85 tilted
  panelWatts: number; // single panel STC watts (e.g. 200)
  panelVoc: number; // single panel STC Voc (e.g. 24.3V for 12V-class 200W)
  panelVmp: number; // single panel STC Vmp (e.g. 20.4V)
  panelIsc: number; // single panel STC Isc (e.g. 10.4A)
  seriesCount: number; // panels in series per string (Ns)
  parallelStrings: number; // parallel strings (Np)
  minTempC: number; // coldest expected morning ambient temp in °C (e.g. -10°C = 14°F)
  vocTempCoeffPct: number; // negative % per °C (typical mono: -0.30)
  mpptMaxV: number; // selected controller ceiling: 75, 100, 150, 250
  mpptMaxA: number; // selected controller rated charge amps: 15, 20, 30, 40, 50, 60, 70, 85, 100
  pvOneWayFt: number; // roof-to-MPPT one-way wire distance (ft)
  battOneWayFt: number; // MPPT-to-battery one-way wire distance (ft)
}

export interface MpptVoltageCheck {
  ceilingV: number;
  coldVocV: number;
  marginV: number;
  marginPct: number;
  status: 'safe' | 'tight' | 'danger';
}

export interface SolarResult {
  input: SolarInput;
  nominalBankV: number;
  bulkChargeV: number;
  bankWh: number;
  dailyNeedWh: number;
  arrayWatts: number;
  panelCount: number;
  arrayVocStc: number;
  arrayVmpStc: number;
  arrayIsc: number;
  coldVocV: number;
  vocFactor: number;
  startupOk: boolean; // Vmp >= bulkChargeV + 5V headroom for MPPT startup
  mpptCheck: MpptVoltageCheck;
  voltageTiers: MpptVoltageCheck[];
  peakChargeAmps: number;
  clippedChargeAmps: number;
  overPanelPct: number;
  recommendedMpptAmps: number;
  recommendedMpptCeilingV: number;
  estimatedHarvestWh: number;
  netBalanceWh: number;
  coveragePct: number;
  pvWire: SizingResult;
  battWire: SizingResult;
  battFuse: FuseAdvice;
  pvBreakerA: number;
}

export const MPPT_VOLTAGE_TIERS = [75, 100, 150, 250] as const;
export const MPPT_AMP_TIERS = [15, 20, 30, 40, 50, 60, 70, 85, 100] as const;

export function nominalLiFePO4V(bankV: SolarBankV): number {
  return bankV === 12 ? 12.8 : bankV === 24 ? 25.6 : 51.2;
}

export function bulkChargeLiFePO4V(bankV: SolarBankV): number {
  // Conservative low-bulk voltage used for peak MPPT output current sizing (13.6V / 27.2V / 54.4V)
  return bankV === 12 ? 13.6 : bankV === 24 ? 27.2 : 54.4;
}

export function coldVocCorrectionFactor(minTempC: number, vocTempCoeffPct = -0.3): number {
  // Below 25°C STC, Voc rises linearly: 1 + |coeff| * (25 - T_min)
  const deltaC = Math.max(0, 25 - minTempC);
  return 1 + (Math.abs(vocTempCoeffPct) / 100) * deltaC;
}

export function evaluateMpptCeiling(coldVocV: number, ceilingV: number): MpptVoltageCheck {
  const marginV = ceilingV - coldVocV;
  const marginPct = (marginV / ceilingV) * 100;
  const status: MpptVoltageCheck['status'] =
    coldVocV >= ceilingV ? 'danger' : marginPct < 8 ? 'tight' : 'safe';
  return { ceilingV, coldVocV, marginV, marginPct, status };
}

export function calculateSolarSystem(input: SolarInput): SolarResult {
  const nominalBankV = nominalLiFePO4V(input.bankV);
  const bulkChargeV = bulkChargeLiFePO4V(input.bankV);
  const bankWh = Math.round(input.bankAh * nominalBankV);
  const dailyNeedWh =
    input.dailyWhOverride && input.dailyWhOverride > 0
      ? Math.round(input.dailyWhOverride)
      : Math.round(bankWh * (input.dailyUsagePct / 100));

  const panelCount = input.seriesCount * input.parallelStrings;
  const arrayWatts = Math.round(input.panelWatts * panelCount);
  const arrayVocStc = input.panelVoc * input.seriesCount;
  const arrayVmpStc = input.panelVmp * input.seriesCount;
  const arrayIsc = input.panelIsc * input.parallelStrings;

  const vocFactor = coldVocCorrectionFactor(input.minTempC, input.vocTempCoeffPct);
  const coldVocV = Number((arrayVocStc * vocFactor).toFixed(1));

  // Victron MPPT requires Vpv >= Vbatt + 5V to wake up
  const startupOk = arrayVmpStc >= bulkChargeV + 5;

  const mpptCheck = evaluateMpptCeiling(coldVocV, input.mpptMaxV);
  const voltageTiers = MPPT_VOLTAGE_TIERS.map((v) => evaluateMpptCeiling(coldVocV, v));

  // Peak battery-side current at realistic 95% MPPT conversion efficiency into bulk voltage
  const peakChargeAmps = Number(((arrayWatts * 0.96) / bulkChargeV).toFixed(1));
  const clippedChargeAmps = Math.min(peakChargeAmps, input.mpptMaxA);
  const overPanelPct = Math.round((peakChargeAmps / input.mpptMaxA) * 100);

  const recommendedMpptAmps =
    MPPT_AMP_TIERS.find((a) => a >= Math.ceil(peakChargeAmps)) ?? MPPT_AMP_TIERS[MPPT_AMP_TIERS.length - 1];
  const safeTier = voltageTiers.find((t) => t.status === 'safe');
  const recommendedMpptCeilingV = safeTier ? safeTier.ceilingV : 250;

  // Effective harvest accounts for clipping if array greatly exceeds selected MPPT output amps
  const effectiveArrayWatts = Math.min(arrayWatts, Math.round(input.mpptMaxA * bulkChargeV * 1.15));
  const estimatedHarvestWh = Math.round(effectiveArrayWatts * input.sunHours * input.derateFactor);
  const netBalanceWh = estimatedHarvestWh - dailyNeedWh;
  const coveragePct = dailyNeedWh > 0 ? Math.round((estimatedHarvestWh / dailyNeedWh) * 100) : 100;

  // PV-to-MPPT wire sizing at array Vmp using 1.25x Isc continuous solar current (NEC 690.8)
  const pvWire = sizeDcCircuit({
    amps: Math.max(1, Number((arrayIsc * 1.25).toFixed(1))),
    systemV: Math.max(12, Math.round(arrayVmpStc)),
    oneWayFt: input.pvOneWayFt,
    maxDropPct: 3,
    insulation: 90,
  });

  // MPPT-to-Battery wire & fuse sized for the controller's rated output amps (not just partial array)
  const battWire = sizeDcCircuit({
    amps: input.mpptMaxA,
    systemV: input.bankV,
    oneWayFt: input.battOneWayFt,
    maxDropPct: 3,
    insulation: 105,
  });
  const battFuse = adviseFuse(battWire.fuseA, input.bankV, false, 0);

  // Two-pole DC PV disconnect breaker rated >= 1.25 x Isc (NEC 690.9 uses 1.56x Isc for OCPD)
  const pvBreakerTiers = [15, 20, 25, 30, 32, 40, 50, 60, 63, 80, 100];
  const pvBreakerA = pvBreakerTiers.find((b) => b >= arrayIsc * 1.56) ?? 100;

  return {
    input,
    nominalBankV,
    bulkChargeV,
    bankWh,
    dailyNeedWh,
    arrayWatts,
    panelCount,
    arrayVocStc,
    arrayVmpStc,
    arrayIsc,
    coldVocV,
    vocFactor,
    startupOk,
    mpptCheck,
    voltageTiers,
    peakChargeAmps,
    clippedChargeAmps,
    overPanelPct,
    recommendedMpptAmps,
    recommendedMpptCeilingV,
    estimatedHarvestWh,
    netBalanceWh,
    coveragePct,
    pvWire,
    battWire,
    battFuse,
    pvBreakerA,
  };
}
