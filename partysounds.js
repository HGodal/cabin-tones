// CabinTones Party sounds: the part of Party mode that keeps going while you drive.
//
// The light show in party.js only runs while parked, so the driver's screen
// stays calm. These sounds play whenever Party is on and the sound is running,
// parked or driving, and change nothing on screen.
//
// Everything follows the drive:
//   speed  -> a club beat that joins in from 5 km/h and builds up in layers:
//             kick (5+), offbeat hi-hats (20+), bassline (35+), claps and
//             sixteenth hats (50+), chord stabs (65+). The tempo climbs from
//             110 to 128 BPM and the filter opens up, all topping out at 80 km/h
//             so nothing rewards driving faster.
//   20, 40, 60, 80 km/h -> a "woo!" whoop with a confetti-cannon pop and sparkles
//   gear shift -> a quick DJ laser zap
//   braking -> the beat goes muffled, like walking out of the club, and comes
//             back when you let go
//
// The music packs (Bass drop and Crescendo) already have their own beat, so
// with those only the whoops, zaps and the braking muffle play.

(function () {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const ct = () => window.CabinTones;
  const partyOn = () => !!(window.CabinTonesParty && window.CabinTonesParty.on);
  const MUSIC_PACKS = ['bassdrop', 'crescendo'];
  const MILESTONES = [20, 40, 60, 80];
  const TOP_KMH = 80;
  const LEVEL = 0.32; // sits under the engine sound

  let ctx = null, bus = null, tone = null, out = null, noise = null;
  let timer = 0, nextStep = 0, step = 0, prevSpeed = 0, chord = 0;
  const stats = { steps: 0, milestones: 0, zaps: 0 };

  function setup() {
    const c = ct();
    if (!c || !c.ctx || !c.master) return false;
    if (ctx === c.ctx) return true;
    ctx = c.ctx;
    bus = ctx.createGain(); bus.gain.value = 0;               // the beat, faded in with speed
    tone = ctx.createBiquadFilter(); tone.type = 'lowpass';   // braking muffle
    tone.frequency.value = 18000; tone.Q.value = 0.9;
    out = ctx.createGain(); out.gain.value = LEVEL;
    bus.connect(tone); tone.connect(out); out.connect(c.master);
    const n = ctx.sampleRate, b = ctx.createBuffer(1, n, n), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    noise = b;
    return true;
  }

  // ---------- instruments ----------
  function env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  function noiseHit(t, dest, type, f, q, peak, dec) {
    const s = ctx.createBufferSource(); s.buffer = noise;
    s.playbackRate.value = rnd(0.9, 1.1);
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = ctx.createGain(); env(g, t, 0.002, peak, dec);
    s.connect(fl); fl.connect(g); g.connect(dest);
    s.start(t, rnd(0, 0.8)); s.stop(t + dec + 0.05);
  }
  function kick(t) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.12);
    env(g, t, 0.003, 1, 0.32);
    o.connect(g); g.connect(bus); o.start(t); o.stop(t + 0.4);
  }
  const hat = (t, v) => noiseHit(t, bus, 'highpass', 7500, 0.7, 0.22 * v, 0.045);
  function clap(t) {
    for (let i = 0; i < 3; i++) noiseHit(t + i * 0.011, bus, 'bandpass', 1500, 1.2, 0.45, i === 2 ? 0.16 : 0.03);
  }
  // Am - F - C - G, one chord a bar.
  const ROOTS = [57, 53, 48, 55];
  const CHORDS = [[69, 72, 76], [65, 69, 72], [67, 72, 76], [67, 71, 74]];
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);
  function bass(t, len, open) {
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = hz(ROOTS[chord] - 12);
    f.type = 'lowpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(300 + 1400 * open, t);
    f.frequency.exponentialRampToValueAtTime(120, t + len);
    env(g, t, 0.005, 0.5, len);
    o.connect(f); f.connect(g); g.connect(bus); o.start(t); o.stop(t + len + 0.05);
  }
  function stab(t, open) {
    const f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'lowpass'; f.frequency.value = 900 + 2600 * open; f.Q.value = 2;
    env(g, t, 0.004, 0.16, 0.18);
    f.connect(g); g.connect(bus);
    for (const m of CHORDS[chord]) for (const det of [-7, 7]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.value = hz(m); o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + 0.25);
    }
  }

  // A rising "woo!" with vibrato, a confetti-cannon pop and a run of sparkles.
  // It sweeps and wobbles, so it can't be mistaken for a horn.
  function whoop(t, m) {
    const fx = out;
    const o = ctx.createOscillator(), v = ctx.createOscillator(), vg = ctx.createGain(), g = ctx.createGain();
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 0.8;
    o.type = 'triangle';
    const base = 320 + m * 2;
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * 3.2, t + 0.55);
    v.frequency.value = 7; vg.gain.value = 25;
    v.connect(vg); vg.connect(o.frequency);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.08);
    g.gain.setValueAtTime(0.35, t + 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
    o.connect(f); f.connect(g); g.connect(fx);
    o.start(t); v.start(t); o.stop(t + 0.8); v.stop(t + 0.8);
    noiseHit(t, fx, 'lowpass', 2500, 0.5, 0.7, 0.25);      // pop
    noiseHit(t + 0.02, fx, 'highpass', 5000, 0.5, 0.25, 0.6); // paper hiss
    const notes = [0, 4, 7, 12, 16, 19, 24];
    notes.forEach((n, i) => {
      const s = ctx.createOscillator(), sg = ctx.createGain(), tt = t + 0.12 + i * 0.06;
      s.type = 'sine'; s.frequency.value = hz(81 + n);
      env(sg, tt, 0.003, 0.12, 0.25);
      s.connect(sg); sg.connect(fx); s.start(tt); s.stop(tt + 0.3);
    });
  }

  function zap(t, up) {
    const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = 'square';
    o.frequency.setValueAtTime(up ? 1600 : 900, t);
    o.frequency.exponentialRampToValueAtTime(up ? 220 : 120, t + 0.16);
    f.type = 'lowpass'; f.frequency.value = 3000;
    env(g, t, 0.002, 0.18, 0.16);
    o.connect(f); f.connect(g); g.connect(out); o.start(t); o.stop(t + 0.2);
  }

  // ---------- sequencer ----------
  function playStep(t, s, speed, music) {
    stats.steps++;
    const v = clamp(speed, 0, TOP_KMH);
    const open = clamp((v - 20) / (TOP_KMH - 20), 0, 1);
    const beat = s % 4 === 0, off = s % 4 === 2, sixteenth = 60 / bpm(v) / 4;
    if (s % 16 === 0) chord = (s / 16) % 4;
    if (music || speed < 4) return; // nothing to hear: skip making nodes
    if (beat) kick(t);
    if (v >= 20 && off) hat(t, 1);
    if (v >= 50 && !off && !beat) hat(t, 0.45);
    if (v >= 35 && (off || s % 16 === 15)) bass(t, sixteenth * 1.6, open);
    if (v >= 50 && (s % 16 === 4 || s % 16 === 12)) clap(t);
    if (v >= 65 && (s % 16 === 3 || s % 16 === 6 || s % 16 === 10)) stab(t, open);
  }
  const bpm = v => 110 + 18 * clamp((v - 5) / (TOP_KMH - 5), 0, 1);

  function tick() {
    const c = ct();
    const live = partyOn() && c && c.state && c.state.running;
    if (!live || !setup()) {
      if (bus) bus.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
      prevSpeed = c && c.state ? c.state.speed || 0 : 0;
      nextStep = 0;
      return;
    }
    const s = c.state, now = ctx.currentTime, speed = s.speed || 0;
    const music = MUSIC_PACKS.includes(s.packId);

    // Beat level: silent when stopped, full from 15 km/h.
    bus.gain.setTargetAtTime(music ? 0 : clamp((speed - 4) / 11, 0, 1), now, 0.4);
    // Braking muffles everything; letting go opens it back up.
    tone.frequency.setTargetAtTime(s.brake > 0.35 ? 420 : 18000, now, s.brake > 0.35 ? 0.08 : 0.25);

    for (const m of MILESTONES) if (prevSpeed < m && speed >= m) { stats.milestones++; whoop(now + 0.02, m); }
    prevSpeed = speed;

    if (nextStep < now) { nextStep = now + 0.05; step = 0; }
    while (nextStep < now + 0.12) {
      playStep(nextStep, step, speed, music);
      nextStep += 60 / bpm(clamp(speed, 0, TOP_KMH)) / 4;
      step = (step + 1) % 64;
    }
  }

  window.addEventListener('cabintones:gear', e => {
    const c = ct();
    if (!partyOn() || !c || !c.state || !c.state.running || !setup()) return;
    stats.zaps++;
    zap(ctx.currentTime + 0.01, e.detail && e.detail.gear > e.detail.from);
  });

  timer = setInterval(tick, 40);
  window.CabinTonesPartySounds = { stats, get level() { return bus ? bus.gain.value : 0; } };
})();
