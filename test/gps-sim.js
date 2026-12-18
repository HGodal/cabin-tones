// Simulated drives for gps.js: how long after a real lift-off the pops/flutter
// trigger fires, and how often it fires when nobody lifted off.
// Run with: node test/gps-sim.js   (add "--old" to compare against the old trend-only tracking)
const createTracker = require('../gps.js');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const OLD = process.argv.includes('--old');

// The tracking before gps.js: trend of the last 2.1 s of fixes only.
function oldTracker() {
  const fixes = [];
  const slope = () => { const n = fixes.length; if (n < 2) return 0; let mt = 0, mv = 0; fixes.forEach(f => { mt += f.t / n; mv += f.v / n; });
    let a = 0, b = 0; fixes.forEach(f => { a += (f.t - mt) * (f.v - mv); b += (f.t - mt) ** 2; }); return b > 1e-6 ? a / b : 0; };
  return {
    addFix(t, v) { fixes.push({ t, v }); while (fixes.length > 2 && t - fixes[0].t > 2.1) fixes.shift(); return false; },
    accel(t) { const l = fixes[fixes.length - 1]; return l && t - l.t < 3 ? slope() : 0; },
    predict(t) { const l = fixes[fixes.length - 1]; return l ? Math.max(0, l.v + this.accel(t) * clamp(t - l.t, 0, 1.2)) : 0; },
    get lifting() { return false; }, hasFix() { return fixes.length > 0; },
  };
}

// Seeded random so runs are repeatable.
let seed = 1;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

// profile(t) -> true speed in km/h. Returns trigger times.
function drive(profile, T, { noise = 0.4, latency = 0.3, rate = 1 } = {}) {
  const tr = OLD ? oldTracker() : createTracker();
  const st = { speed: profile(0), load: 0 };
  let nextFix = rand() / rate, pullStart = null, prevLoad = 0, lastPop = -9;
  const fires = [];
  for (let t = 0; t < T; t += 1 / 60) {
    while (nextFix <= t) {
      let v = Math.max(0, profile(nextFix - latency) + noise * gauss());
      if (v < 2) v = 0;
      if (tr.addFix(nextFix, v)) st.load = Math.min(st.load, 0.1);
      nextFix += (1 + (rand() - 0.5) * 0.1) / rate;
    }
    const dt = 1 / 60, accel = tr.accel(t);
    st.speed += ((tr.hasFix() ? tr.predict(t) : 0) - st.speed) * (1 - Math.exp(-dt / (tr.lifting ? 0.15 : 0.3)));
    const k = 1 - Math.exp(-dt / 0.25);
    st.load += (Math.max(clamp(accel / 8, 0, 1), st.speed > 5 ? 0.15 : 0) - st.load) * k;
    // the trigger in pops.js
    if (st.load > 0.5) { if (pullStart == null) pullStart = t; }
    else if (st.load < 0.2 && prevLoad >= 0.2 && pullStart != null) {
      const pull = t - pullStart; pullStart = null;
      if (pull > 0.25 && t - lastPop > 0.4) { lastPop = t; fires.push(t); }
    }
    if (st.load < 0.2 && prevLoad < 0.2) pullStart = null;
    prevLoad = st.load;
  }
  return fires;
}

// A pull of `a` km/h/s for `dur` s from 40 km/h starting at 5 s, then coasting at `coast`.
const pull = (a, dur, coast) => t => t < 5 ? 40 : t < 5 + dur ? 40 + a * (t - 5) : 40 + a * dur + coast * (t - 5 - dur);

const lat = [];
let missed = 0, missedHard = 0, doubles = 0, runs = 0;
for (const a of [5, 8, 12]) for (const dur of [1.5, 2, 3, 5]) for (const coast of [-1, -4, -8]) for (let r = 0; r < 20; r++) {
  runs++;
  const lift = 5 + dur, f = drive(pull(a, dur, coast), lift + 6).filter(x => x > lift - 0.5);
  if (!f.length) { missed++; if (a >= 8) missedHard++; if (r === 0) console.log(`  missed: ${a} km/h/s for ${dur} s, coast ${coast}`); continue; }
  if (f.length > 1) doubles++;
  lat.push(f[0] - lift);
}
lat.sort((x, y) => x - y);
const pct = p => lat[Math.floor(p * (lat.length - 1))].toFixed(2);
console.log(`${OLD ? 'old' : 'new'} tracking, ${runs} lift-offs: median ${pct(0.5)} s, 90% within ${pct(0.9)} s, worst ${pct(1)} s; missed ${missed} (${missedHard} of them pulls of 8 km/h/s or more), double ${doubles}`);

// False triggers: 10 minutes each of steady cruising, gentle acceleration and wobbly traffic, with noisier GPS.
let falses = 0, early = 0;
const cruise = t => 80;
const gentle = t => 30 + 2 * (t % 30);                               // 2 km/h/s ramps
const wobble = t => 50 + 6 * Math.sin(t / 4) + 0.5 * Math.sin(t * 1.3); // speeding up and slowing down with traffic, no hard pulls
for (const [name, p] of [['cruise', cruise], ['gentle', gentle], ['wobble', wobble]]) for (const noise of [0.4, 1]) {
  const n = drive(p, 600, { noise }).length; falses += n;
  console.log(`  ${name}, noise ${noise} km/h: ${n} triggers in 10 min`);
}
// A long, steady pull with noisy GPS must fire once, at the lift-off, not part-way through.
for (let r = 0; r < 40; r++) for (const a of [6, 10]) early += drive(pull(a, 10, -4), 15, { noise: 1 }).filter(x => x < 14.9).length;
console.log(`  steady 10 s pulls with noise 1 km/h: ${early} triggers before the lift-off in 80 pulls`);
// Gentle pulls (5 km/h/s for 2 s or less) are too soft to count as a pull at all, and a couple of short
// 8 km/h/s pulls end before the trend confirms them: the old tracking misses the same ones.
const ok = OLD || (Number(pct(0.5)) < 1.5 && Number(pct(0.9)) < 2 && missedHard <= 2 && doubles === 0 && falses === 0 && early <= 3);
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
