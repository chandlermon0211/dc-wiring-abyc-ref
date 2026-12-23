// Shared RV & Campervan Appliance Runtime + 24-Hour SoC Curve Engine.
// Accounts for LiFePO4 nominal voltage, DoD reserve, AC inverter efficiency, and zero-load standby waste.

export type RuntimeBankV = 12 | 24 | 48;
export type LoadWindow = '24h' | 'day' | 'night' | 'morning' | 'evening';

export interface ApplianceLoad {
  id: string;
  name: string;
  watts: number; // active running watts
  hours: number; // hours per 24h day
  dutyPct: number; // 100 = steady draw, 35 = cycling compressor fridge
  mode: 'dc' | 'ac'; // native DC vs AC through inverter
  window: LoadWindow; // when in the 24h day this load primarily runs
  enabled: boolean;
}

export interface RuntimeInput {
  bankV: RuntimeBankV;
  bankAh: number;
  dodPct: number; // e.g. 90 for LiFePO4 (leaves 10% BMS floor)
  inverterEffPct: number; // e.g. 88%
  inverterIdleW: number; // zero-load draw while inverter is left ON (e.g. 18W)
  inverterHoursOn: number; // hours/day inverter stays powered ON (0–24)
  solarOffsetWh: number; // optional daily solar replenishment (0 = pure battery runtime)
  loads: ApplianceLoad[];
}

export interface LoadBreakdown {
  load: ApplianceLoad;
  avgWatts: number;
  dailyWh: number; // battery-side Wh (includes inverter conversion loss if AC)
  peakDcAmps: number;
}

export interface RuntimeResult {
  nominalV: number;
  totalWh: number;
  usableWh: number;
  dcLoadsWh: number;
  acLoadsWh: number; // includes inverter conversion loss
  inverterIdleWh: number;
  totalDailyWh: number;
  netDailyDrainWh: number;
  autonomyDays: number; // usableWh / totalDailyWh (no solar)
  autonomyHours: number;
  autonomyDaysWithSolar: number | null; // null = solar covers 100%+
  peakSimultaneousW: number;
  peakSimultaneousAmps: number;
  bmsWarning: boolean; // warns when peak amps exceed 100A on a 100Ah 12V single pack
  breakdown: LoadBreakdown[];
  socCurve: number[]; // 25 points (hour 0..24), SoC % starting at 100%
  endSoc24h: number;
}

export const DEFAULT_RV_LOADS: ApplianceLoad[] = [
  { id: 'fridge', name: '12V Compressor Fridge (45–65L)', watts: 45, hours: 24, dutyPct: 35, mode: 'dc', window: '24h', enabled: true },
  { id: 'starlink', name: 'Starlink Mini / Gen3 (DC Kit)', watts: 48, hours: 8, dutyPct: 100, mode: 'dc', window: 'day', enabled: true },
  { id: 'laptop', name: 'USB-C PD Laptop + Phones', watts: 40, hours: 6, dutyPct: 80, mode: 'dc', window: 'day', enabled: true },
  { id: 'lights', name: 'LED Lights, Roof Fan & Water Pump', watts: 22, hours: 5, dutyPct: 100, mode: 'dc', window: 'evening', enabled: true },
  { id: 'heater', name: '12V Diesel Air Heater (Overnight)', watts: 24, hours: 10, dutyPct: 100, mode: 'dc', window: 'night', enabled: false },
  { id: 'cpap', name: 'CPAP Machine (DC Cord, No Heat)', watts: 18, hours: 8, dutyPct: 100, mode: 'dc', window: 'night', enabled: false },
  { id: 'coffee', name: '1000W Coffee Maker / Microwave', watts: 1000, hours: 0.2, dutyPct: 100, mode: 'ac', window: 'morning', enabled: true },
  { id: 'induction', name: '1500W Portable Induction Cooktop', watts: 1200, hours: 0.4, dutyPct: 75, mode: 'ac', window: 'evening', enabled: false },
];

function hourWeight(hour: number, win: LoadWindow): number {
  if (win === '24h') return 1;
  if (win === 'day') return hour >= 8 && hour < 17 ? 1 : 0;
  if (win === 'night') return hour >= 22 || hour < 7 ? 1 : 0;
  if (win === 'morning') return hour >= 6 && hour < 9 ? 1 : 0;
  // evening
  return hour >= 17 && hour < 22 ? 1 : 0;
}

export function calculateRuntime(input: RuntimeInput): RuntimeResult {
  const nominalV = input.bankV === 12 ? 12.8 : input.bankV === 24 ? 25.6 : 51.2;
  const totalWh = Math.round(input.bankAh * nominalV);
  const usableWh = Math.round(totalWh * (input.dodPct / 100));
  const invEff = Math.max(0.7, Math.min(0.98, input.inverterEffPct / 100));

  let dcLoadsWh = 0;
  let acLoadsWh = 0;
  let peakSimultaneousW = 0;
  const hourlyDrain = new Array<number>(24).fill(0);

  const breakdown: LoadBreakdown[] = [];

  for (const load of input.loads) {
    if (!load.enabled || load.watts <= 0 || load.hours <= 0 || load.dutyPct <= 0) continue;
    const effFactor = load.mode === 'ac' ? 1 / invEff : 1;
    const rawDailyWh = load.watts * load.hours * (load.dutyPct / 100);
    const battDailyWh = rawDailyWh * effFactor;
    const activeBattW = load.watts * effFactor;
    const peakDcAmps = Number((activeBattW / nominalV).toFixed(1));

    if (load.mode === 'dc') dcLoadsWh += battDailyWh;
    else acLoadsWh += battDailyWh;

    // Track worst-case active watts (all enabled AC bursts + baseline DC)
    if (load.mode === 'ac') {
      peakSimultaneousW = Math.max(peakSimultaneousW, activeBattW);
    }

    breakdown.push({
      load,
      avgWatts: Number((battDailyWh / 24).toFixed(1)),
      dailyWh: Math.round(battDailyWh),
      peakDcAmps,
    });

    // Distribute dailyWh across active hours in the 24h curve
    let weightSum = 0;
    for (let h = 0; h < 24; h++) weightSum += hourWeight(h, load.window);
    if (weightSum > 0) {
      for (let h = 0; h < 24; h++) {
        const w = hourWeight(h, load.window);
        if (w > 0) hourlyDrain[h] += (battDailyWh * w) / weightSum;
      }
    }
  }

  // Add continuous DC loads on top of the largest AC burst for realistic peak BMS check
  const dcSteadyW = breakdown
    .filter((b) => b.load.mode === 'dc')
    .reduce((acc, b) => acc + b.load.watts * (b.load.dutyPct / 100), 0);
  peakSimultaneousW = Math.round(peakSimultaneousW + dcSteadyW);

  const hasEnabledAc = breakdown.some((b) => b.load.mode === 'ac');
  const effInvHours = Math.max(0, Math.min(24, input.inverterHoursOn));
  const inverterIdleWh = Math.round(
    (hasEnabledAc || effInvHours > 0 ? input.inverterIdleW * effInvHours : 0)
  );
  if (inverterIdleWh > 0) {
    const perHr = inverterIdleWh / 24;
    for (let h = 0; h < 24; h++) hourlyDrain[h] += perHr;
  }

  // Distribute optional solar offset across daylight hours (9:00–16:00 bell curve)
  const solarWeights = [0, 0, 0, 0, 0, 0, 0, 0, 0.04, 0.1, 0.16, 0.2, 0.2, 0.16, 0.1, 0.04, 0, 0, 0, 0, 0, 0, 0, 0];
  const hourlySolar = solarWeights.map((w) => input.solarOffsetWh * w);

  const socCurve: number[] = [100];
  let currentWh = totalWh;
  for (let h = 0; h < 24; h++) {
    currentWh = Math.min(totalWh, Math.max(0, currentWh - hourlyDrain[h] + hourlySolar[h]));
    socCurve.push(Number(((currentWh / totalWh) * 100).toFixed(1)));
  }

  dcLoadsWh = Math.round(dcLoadsWh);
  acLoadsWh = Math.round(acLoadsWh);
  const totalDailyWh = dcLoadsWh + acLoadsWh + inverterIdleWh;
  const netDailyDrainWh = totalDailyWh - input.solarOffsetWh;

  const autonomyDays = totalDailyWh > 0 ? Number((usableWh / totalDailyWh).toFixed(2)) : 99;
  const autonomyHours = totalDailyWh > 0 ? Math.round((usableWh / totalDailyWh) * 24) : 999;
  const autonomyDaysWithSolar =
    input.solarOffsetWh <= 0
      ? autonomyDays
      : netDailyDrainWh <= 0
        ? null
        : Number((usableWh / netDailyDrainWh).toFixed(2));

  const peakSimultaneousAmps = Number((peakSimultaneousW / nominalV).toFixed(1));
  const bmsWarning = input.bankV === 12 && input.bankAh <= 105 && peakSimultaneousAmps > 95;

  return {
    nominalV,
    totalWh,
    usableWh,
    dcLoadsWh,
    acLoadsWh,
    inverterIdleWh,
    totalDailyWh,
    netDailyDrainWh,
    autonomyDays,
    autonomyHours,
    autonomyDaysWithSolar,
    peakSimultaneousW,
    peakSimultaneousAmps,
    bmsWarning,
    breakdown,
    socCurve,
    endSoc24h: socCurve[24],
  };
}
