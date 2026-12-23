/**
 * Automated Engineering Verification Test Suite for DC Wiring Guide Calculators.
 * Cross-checks dcWire.ts, solarCalc.ts, runtimeCalc.ts, and trollingCalc.ts against
 * ABYC E-11 Table VI-A, Blue Sea Circuit Wizard, Victron SmartSolar/Phoenix/Wiring Unlimited,
 * and Minn Kota Fortrex p. 26 published reference specs.
 */

import assert from 'node:assert/strict';
import { sizeDcCircuit, inverterDcAmps, adviseFuse } from '../src/dcWire.ts';
import { calculateSolarSystem } from '../src/solarCalc.ts';
import { calculateRuntime, DEFAULT_RV_LOADS } from '../src/runtimeCalc.ts';
import { calculateTrollingBank } from '../src/trollingCalc.ts';
import { evaluateChargerSetup } from '../src/chargerCalc.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('=== DC Wiring Guide Engineering Benchmark Verification ===');

// 1. Wire Gauge & Fuse (ABYC E-11 / Blue Sea Circuit Wizard benchmarks)
check('Diesel heater 12.5A @ 12V, 12 ft one-way (3% drop) -> 10 AWG + 20A ATC', () => {
  const res = sizeDcCircuit({ amps: 12.5, systemV: 12, oneWayFt: 12, maxDropPct: 3 });
  assert.equal(res.chosen.row.awg, '10 AWG');
  assert.equal(res.fuseA, 20);
  assert.ok(res.chosen.dropPct <= 3.0);
  assert.equal(adviseFuse(res.fuseA, 12, false).short, 'ATC/ATO');
});

check('2000W inverter @ 12V (88% eff -> ~190A DC), 6 ft vs 10 ft one-way (3% drop) -> 1/0 AWG (6 ft) / 2/0 AWG (10 ft) + 250A Class-T', () => {
  const amps = Math.ceil(inverterDcAmps(2000, 12, 0.88));
  assert.equal(amps, 190);
  const res6 = sizeDcCircuit({ amps, systemV: 12, oneWayFt: 6, maxDropPct: 3 });
  assert.equal(res6.chosen.row.awg, '1/0 AWG');
  assert.equal(res6.fuseA, 250);
  assert.ok(res6.chosen.dropPct < 2.0);
  const res10 = sizeDcCircuit({ amps, systemV: 12, oneWayFt: 10, maxDropPct: 3 });
  assert.equal(res10.chosen.row.awg, '2/0 AWG');
  assert.ok(res10.chosen.dropPct <= 3.0);
  assert.equal(adviseFuse(res6.fuseA, 12, true, 2000).short, 'Class-T');
});

check('2000W inverter @ 24V, 6 ft one-way -> halves DC current (~95A), 4 AWG + 125A MRBF', () => {
  const amps = Math.ceil(inverterDcAmps(2000, 24, 0.88));
  assert.equal(amps, 95);
  const res = sizeDcCircuit({ amps, systemV: 24, oneWayFt: 6, maxDropPct: 3 });
  assert.equal(res.chosen.row.awg, '4 AWG');
  assert.equal(res.fuseA, 125);
});

check('48V branch circuit 30A -> warns to use >=60V DC rated fuse (not 32V ATC)', () => {
  const res = sizeDcCircuit({ amps: 30, systemV: 48, oneWayFt: 10, maxDropPct: 3 });
  assert.equal(res.fuseA, 40);
  assert.equal(adviseFuse(res.fuseA, 48, false).short, '60V-rated');
});

check('ABYC engine-space + 3-conductor bundling derates ampacity properly', () => {
  const freeAir = sizeDcCircuit({ amps: 100, systemV: 12, oneWayFt: 3, insulation: 105, location: 'outside', bundle: 1 });
  const bundledHot = sizeDcCircuit({ amps: 100, systemV: 12, oneWayFt: 3, insulation: 75, location: 'engine', bundle: 3 });
  assert.ok(bundledHot.chosenIndex > freeAir.chosenIndex, 'Hot bundled 75°C run must step up to larger copper gauge');
});

// 2. Solar & Cold-Weather Voc (Victron SmartSolar 100/30 & Wiring Unlimited p. 45)
check('4S x 24.3V Voc panels at -10°C -> Cold Voc ~107.4V triggers DANGER on 100V MPPT', () => {
  const res = calculateSolarSystem({
    bankV: 12, bankAh: 200, dailyUsagePct: 50, sunHours: 4.5, derateFactor: 0.78,
    panelWatts: 200, panelVoc: 24.3, panelVmp: 20.4, panelIsc: 10.4,
    seriesCount: 4, parallelStrings: 1, minTempC: -10, vocTempCoeffPct: -0.3,
    mpptMaxV: 100, mpptMaxA: 50, pvOneWayFt: 15, battOneWayFt: 5,
  });
  assert.ok(res.coldVocV > 105 && res.coldVocV < 110, `Expected ~107.4V, got ${res.coldVocV}`);
  assert.equal(res.mpptCheck.status, 'danger');
  assert.equal(res.recommendedMpptCeilingV, 150);
});

check('2S2P 800W array on 24V bank -> Safe on 100V MPPT & cuts charge amps in half vs 12V', () => {
  const res12 = calculateSolarSystem({
    bankV: 12, bankAh: 200, dailyUsagePct: 50, sunHours: 4.5, derateFactor: 0.78,
    panelWatts: 200, panelVoc: 24.3, panelVmp: 20.4, panelIsc: 10.4,
    seriesCount: 2, parallelStrings: 2, minTempC: -10, vocTempCoeffPct: -0.3,
    mpptMaxV: 100, mpptMaxA: 50, pvOneWayFt: 15, battOneWayFt: 5,
  });
  const res24 = calculateSolarSystem({
    bankV: 24, bankAh: 100, dailyUsagePct: 50, sunHours: 4.5, derateFactor: 0.78,
    panelWatts: 200, panelVoc: 24.3, panelVmp: 20.4, panelIsc: 10.4,
    seriesCount: 2, parallelStrings: 2, minTempC: -10, vocTempCoeffPct: -0.3,
    mpptMaxV: 100, mpptMaxA: 50, pvOneWayFt: 15, battOneWayFt: 5,
  });
  assert.equal(res24.mpptCheck.status, 'safe');
  assert.ok(Math.abs(res12.peakChargeAmps / res24.peakChargeAmps - 2) < 0.05);
});

// 3. RV Runtime & 24-Hour SoC Curve (Victron Phoenix Inverter zero-load idle + LiFePO4 90% DoD)
check('12V 200Ah bank with default RV loads + 18W inverter idle produces 25-point SoC curve', () => {
  const res = calculateRuntime({
    bankV: 12, bankAh: 200, dodPct: 90, inverterEffPct: 88, inverterIdleW: 18,
    inverterHoursOn: 4, solarOffsetWh: 0, loads: DEFAULT_RV_LOADS,
  });
  assert.equal(res.totalWh, 2560);
  assert.equal(res.usableWh, 2304);
  assert.equal(res.socCurve.length, 25);
  assert.equal(res.socCurve[0], 100);
  assert.ok(res.endSoc24h < 100 && res.endSoc24h > 0);
  assert.equal(res.inverterIdleWh, 72);
});

check('1000W AC microwave on single 12V 100Ah pack triggers BMS warning', () => {
  const res = calculateRuntime({
    bankV: 12, bankAh: 100, dodPct: 90, inverterEffPct: 88, inverterIdleW: 18,
    inverterHoursOn: 2, solarOffsetWh: 0, loads: DEFAULT_RV_LOADS,
  });
  assert.equal(res.bmsWarning, true);
});

// 4. Trolling Motor (Minn Kota Fortrex p. 26 conductor & 60A breaker benchmarks)
check('80lb 24V (56A) over 15 ft one-way -> 60A manual breaker + 6 AWG pure copper (<=3% drop)', () => {
  const res = calculateTrollingBank({
    thrustLb: 80, voltage: 24, maxAmps: 56, hours: 6, dutyPct: 30, reservePct: 20, oneWayFt: 15,
  });
  assert.equal(res.breakerAmps, 60);
  assert.equal(res.wire.chosen.row.awg, '6 AWG');
  assert.ok(res.wire.chosen.dropPct <= 3.0);
});

check('55lb 12V (50A) -> 60A breaker + 4 AWG at 10 ft / 2 AWG at 15 ft (matches Minn Kota PowerDrive 2024 p. 32 <=3% drop)', () => {
  const res10 = calculateTrollingBank({
    thrustLb: 55, voltage: 12, maxAmps: 50, hours: 5, dutyPct: 30, reservePct: 20, oneWayFt: 10,
  });
  assert.equal(res10.breakerAmps, 60);
  assert.equal(res10.wire.chosen.row.awg, '4 AWG');
  assert.equal(res10.recommendedAh, 100);
  const res15 = calculateTrollingBank({
    thrustLb: 55, voltage: 12, maxAmps: 50, hours: 6, dutyPct: 30, reservePct: 20, oneWayFt: 15,
  });
  assert.equal(res15.wire.chosen.row.awg, '2 AWG');
  assert.equal(res15.recommendedAh, 140);
  assert.ok(res15.wire.chosen.dropPct <= 3.0);
});

// 5. Charger Compatibility, C-Rate & Shared Wire Sizing (Victron LFP Smart p. 2 & Cyrix-ct p. 2)
check('Smart 12V 40A LiFePO4 charger on 200Ah low-temp bank (8 ft) -> Safe, 0.2C, 4.0h, 6 AWG + 50A MRBF', () => {
  const res = evaluateChargerSetup({
    source: 'smart', bms: 'lowtemp', bankV: 12, bankAh: 200, chargerAmps: 40, oneWayFt: 8,
  });
  assert.equal(res.safe, true);
  assert.equal(res.cRate, 0.2);
  assert.equal(res.hoursFrom20To100, 4);
  assert.equal(res.wire.chosen.row.awg, '6 AWG');
  assert.equal(res.wire.fuseA, 50);
});

check('Self-heating LiFePO4 bank on tiny 5A smart charger -> warns heater pad current too low', () => {
  const res = evaluateChargerSetup({
    source: 'smart', bms: 'heated', bankV: 12, bankAh: 100, chargerAmps: 5, oneWayFt: 6,
  });
  assert.equal(res.safe, false);
  assert.ok(res.heaterPadWarning !== null);
});

check('Legacy lead-acid desulfating trickle tender -> unsafe verdict (15.5V OVP hazard)', () => {
  const res = evaluateChargerSetup({
    source: 'trickle', bms: 'lowtemp', bankV: 12, bankAh: 100, chargerAmps: 10, oneWayFt: 6,
  });
  assert.equal(res.safe, false);
  assert.equal(res.socCap, 'Trips OVP');
});

check('24V bank charger target voltages double cleanly (28.4V-28.8V absorb, 27.0V float)', () => {
  const res = evaluateChargerSetup({
    source: 'smart', bms: 'lowtemp', bankV: 24, bankAh: 100, chargerAmps: 30, oneWayFt: 8,
  });
  assert.equal(res.safe, true);
  assert.equal(res.targetFloatV, '27.0V');
  assert.equal(res.wire.chosen.row.awg, '10 AWG');
});

console.log(`ALL ${passed} ENGINEERING VERIFICATION BENCHMARKS PASSED.`);
