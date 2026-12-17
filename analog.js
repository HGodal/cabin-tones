// CabinTones "analog" packs: more organic, real-sounding synthesis.
// - A combustion core that fires individual cylinder pulses (with tiny random
//   variations, like a real engine) into exhaust-pipe resonances.
// - Tape wow/flutter, soft saturation and a small room reverb for warmth.
(function () {
  const { clamp, noise, osc, gain, filter, set, chain, stopAll } = window.CabinTonesLib;
  const packs = window.CabinTonesPacks;

  // ---------- combustion core (runs in an AudioWorklet) ----------
  const CORE = `
  class Combustion {
    constructor(sr, opts) {
      this.sr = sr;
      this.pattern = opts.pattern || [1];
      this.timing = opts.timing || this.pattern.map(() => 0);
      this.rough = opts.rough ?? 0.12;
      this.decay = opts.decay ?? 0.004;
      this.phase = 0; this.cyl = 0; this.a1 = 0; this.a2 = 0; this.n = 0;
      this.jit = 0;
    }
    render(out, rate, load, jitter) {
      const sr = this.sr, n = this.pattern.length;
      const k1 = Math.exp(-1 / (this.decay * sr));
      const k2 = Math.exp(-1 / (this.decay * 0.25 * sr));
      const kn = Math.exp(-1 / (this.decay * 0.6 * sr));
      for (let i = 0; i < out.length; i++) {
        if (rate > 0) {
          this.phase += rate / sr / (1 + this.timing[this.cyl] + this.jit);
          if (this.phase >= 1) {
            this.phase -= 1;
            this.cyl = (this.cyl + 1) % n;
            const amp = this.pattern[this.cyl] * (1 + (Math.random() - 0.5) * 2 * this.rough);
            this.a1 += amp; this.a2 += amp;
            this.n += amp * (0.25 + load * 0.75);
            this.jit = (Math.random() - 0.5) * 2 * jitter;
          }
        }
        this.a1 *= k1; this.a2 *= k2; this.n *= kn;
        out[i] = (this.a1 - this.a2) + this.n * (Math.random() * 2 - 1) * 0.5;
      }
    }
  }`;
  const WORKLET = CORE + `
  registerProcessor('ct-combustion', class extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [{ name: 'rate', defaultValue: 0, automationRate: 'k-rate' },
              { name: 'load', defaultValue: 0, automationRate: 'k-rate' },
              { name: 'jitter', defaultValue: 0.02, automationRate: 'k-rate' }];
    }
    constructor(o) { super(); this.c = new Combustion(sampleRate, o.processorOptions || {}); this.alive = true;
      this.port.onmessage = e => { if (e.data === 'stop') this.alive = false; }; }
    process(inputs, outputs, p) {
      this.c.render(outputs[0][0], p.rate[0], p.load[0], p.jitter[0]);
      return this.alive;
    }
  });`;
  const Combustion = new Function(CORE + '; return Combustion;')();

  window.CabinTonesInit = async function (ctx) {
    if (ctx.__ctReady !== undefined) return;
    try {
      // Blob URLs are refused when the page is opened from a local file, data URLs are not.
      const url = location.protocol === 'file:'
        ? 'data:text/javascript;charset=utf-8,' + encodeURIComponent(WORKLET)
        : URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url);
      ctx.__ctReady = true;
    } catch (e) {
      console.warn('worklet', e && e.message); ctx.__ctReady = false; // fall back to ScriptProcessor below
    }
  };

  // Returns { node, rate, load, jitter, stop } with AudioParam-like setters.
  function combustion(ctx, opts) {
    if (ctx.__ctReady) {
      const node = new AudioWorkletNode(ctx, 'ct-combustion', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: opts });
      const P = node.parameters;
      return { node, rate: P.get('rate'), load: P.get('load'), jitter: P.get('jitter'), stop() { node.port.postMessage('stop'); node.disconnect(); } };
    }
    const c = new Combustion(ctx.sampleRate, opts);
    const node = ctx.createScriptProcessor(1024, 1, 1);
    const fake = v => ({ value: v, setTargetAtTime(x) { this.value = x; } });
    const r = { node, rate: fake(0), load: fake(0), jitter: fake(0.02), stop() { node.onaudioprocess = null; node.disconnect(); } };
    node.onaudioprocess = e => c.render(e.outputBuffer.getChannelData(0), r.rate.value, r.load.value, r.jitter.value);
    return r;
  }

  // ---------- warmth helpers ----------
  function brownBuffer(ctx, seconds = 4) {
    const len = ctx.sampleRate * seconds, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) { b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = b * 3.5; }
    return buf;
  }
  function brown(ctx) { const s = ctx.createBufferSource(); s.buffer = brownBuffer(ctx); s.loop = true; s.start(); return s; }

  function saturator(ctx, drive = 2) {
    const ws = ctx.createWaveShaper(), c = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) { const x = i / 1024 - 1; c[i] = Math.tanh(x * drive) / Math.tanh(drive); }
    ws.curve = c; ws.oversample = '2x';
    return ws;
  }

  // Small room reverb from a synthetic impulse response. Returns an input node.
  function space(ctx, dest, wet = 0.2, seconds = 1.2) {
    const input = gain(ctx, 1), dry = gain(ctx, 1), wetG = gain(ctx, wet);
    const conv = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * seconds), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / ctx.sampleRate;
        lp += ((Math.random() * 2 - 1) - lp) * clamp(0.9 - t * 0.6, 0.15, 0.9); // darker as it decays
        d[i] = lp * Math.exp(-t / (seconds * 0.22));
      }
    }
    conv.buffer = ir;
    input.connect(dry); dry.connect(dest);
    input.connect(conv); conv.connect(wetG); wetG.connect(dest);
    input._parts = [conv];
    return input;
  }

  // Tape wow and flutter: a tiny, wandering pitch wobble. Returns an input node.
  function tape(ctx, dest, depth = 1) {
    const input = gain(ctx, 1), d = ctx.createDelay(0.05);
    d.delayTime.value = 0.012;
    const wow = osc(ctx, 'sine', 0.55), wowG = gain(ctx, 0.0009 * depth);
    const flut = osc(ctx, 'sine', 6.3), flutG = gain(ctx, 0.00012 * depth);
    chain(wow, wowG, d.delayTime); chain(flut, flutG, d.delayTime);
    chain(input, d, dest);
    input._parts = [wow, flut];
    return input;
  }

  // Engine speed (rpm) from road speed through a virtual gearbox.
  function gearRpm(speed, load, gears, idle, low, high) {
    if (speed < 2) return idle + load * 1800;
    let g = 0; while (g < gears.length - 2 && speed > gears[g + 1]) g++;
    const frac = clamp((speed - gears[g]) / (gears[g + 1] - gears[g]), 0, 1.25);
    return low + frac * (high - low) + load * 350;
  }

  // Random walk used for organic drift.
  function drift(v, amount, pull = 0.01) { return v + (Math.random() - 0.5) * amount - v * pull; }

  // Combustion engine voice: pulses -> exhaust resonances -> drive -> muffler.
  function engineVoice(ctx, dest, o) {
    const core = combustion(ctx, o);
    const hp = filter(ctx, 'highpass', 25, 0.7);
    core.node.connect(hp);
    const sum = gain(ctx, 1);
    const direct = gain(ctx, o.direct ?? 0.4); hp.connect(direct); direct.connect(sum);
    o.resonances.forEach(([f, q, g]) => { const bp = filter(ctx, 'bandpass', f, q), bg = gain(ctx, g); chain(hp, bp, bg, sum); });
    const pre = gain(ctx, 1), sat = saturator(ctx, 2.5), muff = filter(ctx, 'lowpass', 600, 0.9);
    chain(sum, pre, sat, muff, dest);
    return { core, pre, muff, stop() { core.stop(); } };
  }

  // Road and tyre roar, rises with speed.
  function roadVoice(ctx, dest) {
    const src = brown(ctx), lp = filter(ctx, 'lowpass', 180, 0.7), g = gain(ctx, 0);
    chain(src, lp, g, dest);
    return { src, update(s) { set(g.gain, clamp(s.speed / 130, 0, 1) * 0.35, s.now, 0.3); set(lp.frequency, 120 + s.speed * 2.5, s.now, 0.3); } };
  }

  const added = [];

  // ---------- V8 muscle (rebuilt) ----------
  added.push({
    id: 'v8', name: 'V8 muscle', desc: 'Lumpy cross-plane burble, real gear shifts',
    create(ctx, out) {
      const bus = gain(ctx, 0.5); bus.connect(out);
      const room = space(ctx, bus, 0.12, 0.8);
      const eng = engineVoice(ctx, room, {
        pattern: [1, .72, .95, .68, 1, .8, .7, .92],
        timing: [.09, -.07, .06, -.08, .07, -.06, .05, -.06],
        rough: 0.16, decay: 0.0045,
        resonances: [[92, 3, 1.2], [230, 2.2, 0.7], [510, 3, 0.3]],
      });
      const road = roadVoice(ctx, bus);
      const gears = [0, 28, 55, 85, 120, 170];
      let lope = 0;
      return {
        update(s) {
          lope = drift(lope, 18, 0.05);
          const rpm = gearRpm(s.speed, s.load, gears, 780 + lope, 1600, 5600);
          set(eng.core.rate, rpm / 60 * 4, s.now, 0.05);       // a V8 fires 4 times per revolution
          set(eng.core.load, s.load, s.now);
          set(eng.pre.gain, 0.8 + s.load * 1.6, s.now);
          set(eng.muff.frequency, 280 + rpm * 0.1 + s.load * 1600, s.now, 0.08);
          set(bus.gain, 0.35 + s.load * 0.25, s.now, 0.1);
          road.update(s);
        },
        stop() { eng.stop(); stopAll([road.src, ...room._parts, bus]); }
      };
    }
  });

  // ---------- Radial prop plane ----------
  added.push({
    id: 'prop', name: 'Radial prop plane', desc: 'Nine rough cylinders and a big propeller',
    create(ctx, out) {
      const bus = gain(ctx, 0.33); bus.connect(out);
      const room = space(ctx, bus, 0.2, 1.6);
      const eng = engineVoice(ctx, room, {
        pattern: [1, .85, .95, .8, 1, .9, .82, .97, .88],
        rough: 0.28, decay: 0.006,
        resonances: [[75, 2, 1.1], [170, 2, 0.6], [380, 2.5, 0.25]],
      });
      // Propeller: blade-pass buzz with a "whup" from the blades passing.
      const prop = osc(ctx, 'sawtooth', 60), propF = filter(ctx, 'bandpass', 120, 1.5), propG = gain(ctx, 0.12);
      chain(prop, propF, propG, room);
      const air = noise(ctx), airF = filter(ctx, 'bandpass', 800, 0.6), airG = gain(ctx, 0); chain(air, airF, airG, bus);
      let rpm = 900;
      return {
        update(s) {
          const target = s.speed < 2 ? 900 + s.load * 900 : 1500 + clamp(s.speed / 150, 0, 1) * 900 + s.load * 300;
          rpm += (target - rpm) * 0.03; // heavy propeller: slow to change speed
          set(eng.core.rate, rpm / 60 * 4.5, s.now, 0.05);     // 9 cylinders, 4-stroke
          set(eng.core.load, s.load, s.now);
          set(eng.pre.gain, 0.9 + s.load * 1.2, s.now);
          set(eng.muff.frequency, 400 + rpm * 0.25 + s.load * 800, s.now);
          const blade = rpm * 0.6 / 60 * 3;                    // reduction gear, 3 blades
          set(prop.frequency, blade, s.now);
          set(propF.frequency, blade * 2, s.now);
          set(propG.gain, 0.06 + s.load * 0.1 + rpm / 30000, s.now);
          set(airG.gain, clamp(s.speed / 140, 0, 1) * 0.12, s.now, 0.3);
          set(airF.frequency, 500 + s.speed * 8, s.now, 0.3);
        },
        stop() { eng.stop(); stopAll([prop, air, ...room._parts, bus]); }
      };
    }
  });

  // ---------- Analog synth drone ----------
  added.push({
    id: 'analog', name: 'Analog synth', desc: 'Warm drifting oscillators, tape and filter sweeps',
    create(ctx, out) {
      const bus = gain(ctx, 0.35); bus.connect(out);
      const room = space(ctx, bus, 0.35, 2.2);
      const wob = tape(ctx, room, 1);
      const sat = saturator(ctx, 1.8);
      const f1 = filter(ctx, 'lowpass', 400, 5), f2 = filter(ctx, 'lowpass', 600, 0.8); // 24 dB "ladder"-ish
      chain(f1, f2, sat, wob);
      const vo = [['sawtooth', 1], ['sawtooth', 1], ['sawtooth', 2], ['square', 0.5]].map(([t, mul]) => {
        const o = osc(ctx, t, 55 * mul), g = gain(ctx, t === 'square' ? 0.25 : 0.2);
        chain(o, g, f1);
        return { o, mul, drift: 0 };
      });
      const hiss = noise(ctx), hissF = filter(ctx, 'highpass', 6000), hissG = gain(ctx, 0.004); chain(hiss, hissF, hissG, bus);
      let fd = 0, env = 0, lastLoad = 0;
      return {
        update(s) {
          const base = 49 * Math.pow(2, clamp(s.speed, 0, 200) / 90);
          vo.forEach(v => { v.drift = drift(v.drift, 0.8, 0.02); set(v.o.frequency, base * v.mul, s.now, 0.35); set(v.o.detune, v.drift * 6, s.now, 0.2); });
          // Filter "envelope" that blooms when you press on, then settles.
          if (s.load > lastLoad + 0.02) env = Math.min(1, env + 0.06); else env *= 0.985;
          lastLoad = s.load;
          fd = drift(fd, 30, 0.02);
          set(f1.frequency, clamp(180 + s.speed * 9 + env * 2600 + fd, 80, 9000), s.now, 0.08);
          set(f2.frequency, clamp(260 + s.speed * 12 + env * 3200 + fd, 120, 12000), s.now, 0.08);
          set(bus.gain, 0.28 + env * 0.12 + s.speed / 900, s.now, 0.1);
        },
        stop() { stopAll([...vo.map(v => v.o), hiss, ...room._parts, ...wob._parts, bus]); }
      };
    }
  });

  // ---------- Tonewheel organ through a rotating speaker ----------
  added.push({
    id: 'organ', name: 'Organ and rotary speaker', desc: 'Chords change with speed, speaker spins up',
    create(ctx, out) {
      const bus = gain(ctx, 0.3); bus.connect(out);
      const room = space(ctx, bus, 0.25, 1.8);
      // Drawbars as harmonics of the 16' sub-fundamental: 16', 5 1/3', 8', 4', 2 2/3', 2'
      const real = new Float32Array(17), imag = new Float32Array(17);
      [[1, 1], [3, 0.9], [2, 1], [4, 0.5], [6, 0.25], [8, 0.2], [16, 0.05]].forEach(([h, a]) => { imag[h] = a; });
      const wave = ctx.createPeriodicWave(real, imag);
      const pre = gain(ctx, 1), drive = saturator(ctx, 2.2);
      chain(pre, drive);
      const chords = [[50, 57, 60, 65], [55, 59, 62, 65], [48, 55, 60, 64], [45, 52, 60, 64], [53, 57, 60, 64]];
      const midi = m => 440 * Math.pow(2, (m - 69) / 12);
      const voices = chords[0].map(m => { const o = ctx.createOscillator(); o.setPeriodicWave(wave); o.frequency.value = midi(m) / 2; o.start(); const g = gain(ctx, 0.12); chain(o, g, pre); return o; });
      // Key click on chord change
      const click = noise(ctx), clickF = filter(ctx, 'bandpass', 2500, 1), clickG = gain(ctx, 0); chain(click, clickF, clickG, pre);

      // Rotary speaker: bass drum + treble horn spinning at different speeds.
      const bassLp = filter(ctx, 'lowpass', 800), hornHp = filter(ctx, 'highpass', 800);
      drive.connect(bassLp); drive.connect(hornHp);
      const bassAm = gain(ctx, 0.8), hornAm = gain(ctx, 0.75);
      const hornDelay = ctx.createDelay(0.01); hornDelay.delayTime.value = 0.002;
      const bassPan = ctx.createStereoPanner(), hornPan = ctx.createStereoPanner();
      chain(bassLp, bassAm, bassPan, room);
      chain(hornHp, hornDelay, hornAm, hornPan, room);
      const hornLfo = osc(ctx, 'sine', 0.8), bassLfo = osc(ctx, 'sine', 0.7);
      chain(hornLfo, gain(ctx, 0.25), hornAm.gain);
      chain(hornLfo, gain(ctx, 0.0006), hornDelay.delayTime);   // Doppler
      chain(hornLfo, gain(ctx, 0.7), hornPan.pan);
      chain(bassLfo, gain(ctx, 0.15), bassAm.gain);
      chain(bassLfo, gain(ctx, 0.4), bassPan.pan);

      let chordIdx = 0, fast = false;
      return {
        update(s) {
          const idx = s.speed < 3 ? 0 : 1 + Math.floor(s.speed / 22) % (chords.length - 1);
          if (idx !== chordIdx) {
            chordIdx = idx;
            chords[idx].forEach((m, i) => voices[i].frequency.setTargetAtTime(midi(m) / 2, s.now, 0.004));
            clickG.gain.setValueAtTime(0.25, s.now); clickG.gain.setTargetAtTime(0, s.now + 0.005, 0.01);
          }
          const wantFast = s.speed > 60 || s.load > 0.6;
          if (wantFast !== fast) {
            fast = wantFast;
            // A real rotor takes a moment to spin up or down.
            hornLfo.frequency.setTargetAtTime(fast ? 6.8 : 0.8, s.now, fast ? 0.5 : 1.2);
            bassLfo.frequency.setTargetAtTime(fast ? 5.9 : 0.7, s.now, fast ? 1.5 : 2.5);
          }
          set(pre.gain, 0.7 + s.load * 0.9, s.now);
          set(bus.gain, 0.55 + s.load * 0.2 + s.speed / 600, s.now, 0.15);
        },
        stop() { stopAll([...voices, click, hornLfo, bassLfo, ...room._parts, bus]); }
      };
    }
  });

  // ---------- Wind rush ----------
  added.push({
    id: 'wind', name: 'Wind rush', desc: 'Gusting air and road roar, like a window down',
    create(ctx, out) {
      const bus = gain(ctx, 1.5); bus.connect(out);
      const w = noise(ctx), b = brown(ctx);
      const bands = [[b, 180, 0.7, -0.4], [w, 650, 1.2, 0.3], [w, 1800, 3, -0.2], [w, 3600, 6, 0.5]].map(([src, f, q, pan]) => {
        const bp = filter(ctx, 'bandpass', f, q), g = gain(ctx, 0), p = ctx.createStereoPanner(); p.pan.value = pan;
        chain(src, bp, g, p, bus);
        return { bp, g, f, gust: 0 };
      });
      const road = roadVoice(ctx, bus);
      return {
        update(s) {
          const v = clamp(s.speed / 120, 0, 1.4);
          bands.forEach((band, i) => {
            band.gust = clamp(drift(band.gust, 0.06, 0.004), -0.6, 0.6);
            const level = [0.9, 0.35, 0.12, 0.05][i] * v * v * (1 + band.gust);
            set(band.g.gain, 0.003 + Math.max(0, level), s.now, 0.12);
            set(band.bp.frequency, band.f * (0.8 + v * 0.5) * (1 + band.gust * 0.3), s.now, 0.2);
          });
          road.update(s);
        },
        stop() { stopAll([w, b, road.src, bus]); }
      };
    }
  });

  // Insert before "Your own loop" so that stays last.
  const customIdx = packs.findIndex(p => p.id === 'custom');
  packs.splice(customIdx, 0, ...added);
})();
