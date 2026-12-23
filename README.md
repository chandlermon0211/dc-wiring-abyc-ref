# DC Wiring & ABYC E-11 Reference Helpers

Zero-dependency TypeScript calculation engines and verified engineering benchmarks extracted from the free browser calculators at [DC Wiring Guide](https://dcwiringguide.com/tools/).

## What Is Included

| File | Purpose | Interactive Web Tool |
|---|---|---|
| [`src/dcWire.ts`](./src/dcWire.ts) | 18 AWG to 4/0 AWG wire sizing across 12V/24V/48V DC using ABYC E-11 ampacity tables (75C/105C insulation, engine-room & bundling derating, 3% or 10% voltage drop) plus fuse sizing (ANL / MRBF / Class T / ATO) | [DC Wire Gauge & Fuse Calculator](https://dcwiringguide.com/tools/wire-gauge-fuse-calculator/) |
| [`src/solarCalc.ts`](./src/solarCalc.ts) | 12V/24V/48V solar array harvest, MPPT controller current sizing, and cold-weather open-circuit voltage (`Voc`) safety checks | [Solar Charge & Cold-Voc Calculator](https://dcwiringguide.com/tools/solar-charge-calculator/) |
| [`src/runtimeCalc.ts`](./src/runtimeCalc.ts) | 24-hour battery state-of-charge modeling with appliance duty cycles, inverter efficiency, and idle standby draw | [RV Appliance Runtime Calculator](https://dcwiringguide.com/tools/rv-appliance-runtime-calculator/) |
| [`src/trollingCalc.ts`](./src/trollingCalc.ts) | 12V/24V/36V trolling motor runtime, breaker sizing, and cable gauge calculations | [Trolling Motor Battery Calculator](https://dcwiringguide.com/tools/trolling-motor-battery-calculator/) |
| [`src/chargerCalc.ts`](./src/chargerCalc.ts) | LiFePO4 / AGM / flooded lead-acid charger voltage profile, C-rate, and low-temperature safety checks | [Charger Compatibility Checker](https://dcwiringguide.com/tools/charger-compatibility-checker/) |
| [`test/verify-tool-math.mjs`](./test/verify-tool-math.mjs) | 15 automated engineering benchmarks checking ABYC E-11 derating, cold-weather Voc limits, inverter DC current, and manufacturer datasheet figures | [All 8 Free DC Tools](https://dcwiringguide.com/tools/) |

## Quick Usage (Node 22.6+ with Type Stripping)

```js
import { sizeDcCircuit, inverterDcAmps } from './src/dcWire.ts';
import { calculateSolarSystem } from './src/solarCalc.ts';

// Size cables for a 2000W 12V inverter on a 6 ft one-way run (3% voltage drop cap)
const amps = inverterDcAmps(2000, 12, 0.88);
const result = sizeDcCircuit({
  amps,
  voltage: 12,
  oneWayFeet: 6,
  maxDropPct: 3,
  insulationC: 105,
  inEngineSpace: false,
  bundledConductors: 2,
});
console.log(result.recommendedAwg, result.fuseAdvice.recommendedAmps);

// Check 2S solar array cold-weather Voc against a 100V MPPT limit
const solar = calculateSolarSystem({
  bankVoltage: 12,
  bankAh: 200,
  panelWatts: 200,
  panelVoc: 24.3,
  panelIsc: 10.2,
  seriesCount: 2,
  parallelCount: 1,
  minTempC: -15,
  vocTempCoeffPctPerC: -0.3,
  mpptMaxVoc: 100,
  mpptMaxAmps: 40,
  sunHours: 4.5,
  oneWayPvFeet: 15,
});
console.log(solar.coldVoc, solar.vocSafe);
```

## Run Engineering Benchmarks

```bash
npm test
```

All 15 benchmarks run locally with zero external dependencies using Node's built-in `node:assert/strict` and `--experimental-strip-types`.

## Standards & Safety Disclaimer

Calculations follow published ABYC E-11 copper conductor ampacity/derating tables and manufacturer specification sheets for educational and planning reference. Always verify final conductor, overcurrent protection, and installation details against your equipment manual and applicable ABYC/NEC codes (or consult a certified marine/RV electrician).

## License

MIT.
