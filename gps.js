// CabinTones speed tracker: turns GPS fixes (about one a second) into a smooth
// speed, an acceleration and quick lift-off detection.
//
// Acceleration is the least-squares trend of the last ~2 s of fixes. That keeps
// GPS noise from reading as a pull and release every second, but on its own it
// is slow: after you lift off, the trend only drops below "accelerating" two
// fixes later, about 2 to 3 s too late for pops and flutter.
//
// So lift-offs are also detected from the newest fix alone. Only when the trend
// already shows a real pull (at least PULL km/h per second), and the newest fix
// shows the car has stopped gaining speed (at most LIFT_MAX km/h/s since the
// previous fix, and at least DROP below the trend), it counts as a lift-off
// right away. On noisy GPS the drop has to be bigger, so a bad fix part-way
// through a long pull doesn't pop. The acceleration then follows that newest step until the trend
// catches up, so the engine note drops at once as well. A noisy fix can't start
// a pull, so it can't fake a lift-off either.

(function (root) {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const WINDOW = 2.1;    // s of fixes in the trend: about three at 1 Hz
  const PULL = 3.5;      // km/h/s trend that counts as pulling
  const LIFT_FRAC = 0.6; // newest step at most this share of the trend: the pull has ended
  const DROP = 3;        // km/h/s the newest step must be below the trend
  const NOISE_K = 3.5;   // the drop must also beat 3.5x the step-to-step GPS noise seen so far
  const STEP_MIN = 0.6;  // s: the newest step spans at least this, so fast GPS doesn't add noise
  const STALE = 3;       // s without a fix: hold speed, no acceleration
  const AHEAD = 1.2;     // s at most to carry the speed along between fixes

  function slope(fixes) {
    const n = fixes.length;
    if (n < 2) return 0;
    let mt = 0, mv = 0;
    fixes.forEach(f => { mt += f.t / n; mv += f.v / n; });
    let num = 0, den = 0;
    fixes.forEach(f => { num += (f.t - mt) * (f.v - mv); den += (f.t - mt) ** 2; });
    return den > 1e-6 ? num / den : 0;
  }

  function createSpeedTracker() {
    const fixes = []; // { t: seconds, v: km/h }
    let trend = 0, lift = null; // lift: { accel, at } while a detected lift-off is ahead of the trend
    // Recent steps, to judge the GPS noise: noisy GPS needs a bigger drop.
    const steps = [];
    // Typical step-to-step noise in km/h/s, from the median jump between steps, so
    // one real change (starting a pull) doesn't count as noise.
    function stepNoise() {
      if (steps.length < 4) return 1;
      const d = [];
      for (let i = 1; i < steps.length; i++) d.push(Math.abs(steps[i] - steps[i - 1]));
      d.sort((a, b) => a - b);
      return d[Math.floor(d.length / 2)] * 1.4826 / Math.sqrt(3);
    }

    // The newest step: newest fix against the latest fix at least STEP_MIN before it.
    function stepAccel() {
      const last = fixes[fixes.length - 1];
      for (let i = fixes.length - 2; i >= 0; i--) {
        const dt = last.t - fixes[i].t;
        if (dt >= STEP_MIN) return (last.v - fixes[i].v) / dt;
      }
      return null;
    }

    return {
      // Adds a fix; returns true when it shows a fresh lift-off.
      addFix(t, v) {
        const prevTrend = trend;
        fixes.push({ t, v });
        while (fixes.length > 2 && t - fixes[0].t > WINDOW) fixes.shift();
        trend = slope(fixes);
        const step = stepAccel();
        if (step == null) return false;
        const prev = fixes[fixes.length - 2];
        // The same speed twice while pulling is a repeated fix, not a lift-off.
        const repeat = prev && v > 0 && v === prev.v;
        const noise = stepNoise();
        if (!repeat) { steps.push(step); if (steps.length > 8) steps.shift(); }
        if (lift) {
          // Ends when the trend has caught up, or you are pulling again.
          if (step > PULL || trend <= step + 0.5) lift = null;
          else lift.accel = Math.min(step, 0);
          return false;
        }
        if (!repeat && prevTrend >= PULL && step <= prevTrend * LIFT_FRAC && prevTrend - step >= Math.max(DROP, NOISE_K * noise)) {
          // The newest step can still hold part of the pull: treat it as no longer gaining.
          lift = { accel: Math.min(step, 0), at: t };
          return true;
        }
        return false;
      },
      // Acceleration in km/h per second at time t.
      accel(t) {
        const last = fixes[fixes.length - 1];
        if (!last || t - last.t >= STALE) return 0; // a tunnel, say
        return lift ? Math.min(trend, lift.accel) : trend;
      },
      // Where the speed should be at time t: the newest fix carried along the acceleration.
      predict(t) {
        const last = fixes[fixes.length - 1];
        if (!last) return 0;
        return Math.max(0, last.v + this.accel(t) * clamp(t - last.t, 0, AHEAD));
      },
      get lifting() { return !!lift; },
      hasFix() { return fixes.length > 0; },
      reset() { fixes.length = 0; trend = 0; lift = null; steps.length = 0; },
    };
  }

  root.CabinTonesSpeedTracker = createSpeedTracker;
  if (typeof module !== 'undefined' && module.exports) module.exports = createSpeedTracker;
})(typeof window !== 'undefined' ? window : globalThis);
