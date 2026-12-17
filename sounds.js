// CabinTones sound packs. Every sound is synthesized live with the Web Audio API,
// so no audio files are needed (except the optional "Your own loop" pack).
//
// Each pack: { id, name, desc, create(ctx, out) -> { update(s), stop() } }
// s = { speed: km/h, load: 0..1 (accelerating), brake: 0..1, now: ctx time }

(function () {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const T = 0.06; // smoothing time constant for parameter changes

  function noiseBuffer(ctx, seconds = 2) {
    const len = ctx.sampleRate * seconds;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }
  function noise(ctx) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    src.start();
    return src;
  }
  function osc(ctx, type, freq) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.start();
    return o;
  }
  function gain(ctx, v = 0) { const g = ctx.createGain(); g.gain.value = v; return g; }
  function filter(ctx, type, freq, q = 1) {
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    return f;
  }
  function set(param, value, now, t = T) { param.setTargetAtTime(value, now, t); }
  function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }
  function stopAll(nodes) { nodes.forEach(n => { try { n.stop && n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} }); }

  // Simple lookahead scheduler for rhythmic packs (chuffs, chiptune notes).
  function scheduler(ctx, play) {
    let next = 0;
    return function (interval) {
      const now = ctx.currentTime;
      if (!isFinite(interval)) { next = now; return; }
      if (next < now) next = now;
      while (next < now + 0.12) { play(next); next += interval; }
    };
  }

  const packs = [];

  // 1. Starship: deep detuned hum that rises and opens up, with a rushing whoosh.
  packs.push({
    id: 'starship', name: 'Starship', desc: 'Warp hum and whoosh',
    create(ctx, out) {
      const bus = gain(ctx, 0.5); bus.connect(out);
      const lp = filter(ctx, 'lowpass', 300, 6); lp.connect(bus);
      const lfo = osc(ctx, 'sine', 0.3); const lfoAmt = gain(ctx, 80); chain(lfo, lfoAmt, lp.frequency);
      const voices = [-8, 0, 7].map(d => { const o = osc(ctx, 'sawtooth', 55); o.detune.value = d; const g = gain(ctx, 0.18); chain(o, g, lp); return o; });
      const sub = osc(ctx, 'sine', 27.5); const subG = gain(ctx, 0.35); chain(sub, subG, bus);
      const n = noise(ctx); const bp = filter(ctx, 'bandpass', 400, 0.8); const nG = gain(ctx, 0); chain(n, bp, nG, bus);
      return {
        update(s) {
          const k = s.speed / 100;
          const base = 55 * (1 + k * 1.2);
          voices.forEach(v => set(v.frequency, base, s.now, 0.25));
          set(sub.frequency, base / 2, s.now, 0.25);
          set(lp.frequency, 250 + k * 900 + s.load * 1800, s.now, 0.15);
          set(lfo.frequency, 0.3 + k * 3, s.now);
          set(bp.frequency, 300 + k * 2500, s.now);
          set(nG.gain, clamp(k * 0.35 + s.load * 0.15, 0, 0.6), s.now);
        },
        stop() { stopAll([...voices, sub, lfo, n, bus]); }
      };
    }
  });

  // 2. Jet turbine: spooling whine plus roaring exhaust.
  packs.push({
    id: 'jet', name: 'Jet turbine', desc: 'Spooling whine and roar',
    create(ctx, out) {
      const bus = gain(ctx, 1.3); bus.connect(out);
      const whine = osc(ctx, 'sine', 900); const whine2 = osc(ctx, 'triangle', 1800);
      const wG = gain(ctx, 0.05); whine.connect(wG); const w2G = gain(ctx, 0.015); whine2.connect(w2G);
      wG.connect(bus); w2G.connect(bus);
      const n = noise(ctx);
      const roarF = filter(ctx, 'lowpass', 300, 0.7); const roarG = gain(ctx, 0.2); chain(n, roarF, roarG, bus);
      const hissF = filter(ctx, 'highpass', 4000, 0.7); const hissG = gain(ctx, 0.02); chain(n, hissF, hissG, bus);
      let spool = 0;
      return {
        update(s) {
          // The turbine "spools" toward a target with lag, like a real engine.
          const target = clamp(0.2 + s.speed / 160 + s.load * 0.5, 0, 1.2);
          spool += (target - spool) * 0.02;
          set(whine.frequency, 700 + spool * 2600, s.now);
          set(whine2.frequency, (700 + spool * 2600) * 2.01, s.now);
          set(wG.gain, 0.03 + spool * 0.06, s.now);
          set(roarF.frequency, 200 + spool * 1400, s.now);
          set(roarG.gain, 0.12 + spool * 0.45, s.now);
          set(hissG.gain, 0.01 + spool * 0.05, s.now);
        },
        stop() { stopAll([whine, whine2, n, bus]); }
      };
    }
  });

  // 3. Retro 8-bit: chiptune arpeggio whose tempo and pitch climb with speed.
  packs.push({
    id: 'chip', name: 'Retro 8-bit', desc: 'Arcade arpeggios',
    create(ctx, out) {
      const bus = gain(ctx, 0.5); bus.connect(out);
      const lead = osc(ctx, 'square', 220); const leadG = gain(ctx, 0); chain(lead, leadG, bus);
      const bass = osc(ctx, 'triangle', 55); const bassG = gain(ctx, 0.25); chain(bass, bassG, bus);
      const scale = [0, 3, 5, 7, 10, 12, 10, 7];
      let step = 0, speed = 0, load = 0;
      const tick = scheduler(ctx, t => {
        const root = 220 * Math.pow(2, Math.floor(speed / 30) * 2 / 12);
        const f = root * Math.pow(2, scale[step % scale.length] / 12);
        lead.frequency.setValueAtTime(f, t);
        leadG.gain.setValueAtTime(0.14 + load * 0.08, t);
        leadG.gain.setTargetAtTime(0.02, t + 0.03, 0.04);
        if (step % 4 === 0) bass.frequency.setValueAtTime(root / 4, t);
        step++;
      });
      return {
        update(s) {
          speed = s.speed; load = s.load;
          const bps = s.speed < 1 && s.load < 0.05 ? 3 : 4 + s.speed / 8 + s.load * 6;
          tick(1 / bps);
        },
        stop() { stopAll([lead, bass, bus]); }
      };
    }
  });

  // 4. V8 muscle: firing pulses through a virtual 5-speed gearbox.
  packs.push({
    id: 'v8', name: 'V8 muscle', desc: 'Burbling eight with gear shifts',
    create(ctx, out) {
      const bus = gain(ctx, 0.25); bus.connect(out);
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 3); }
      shaper.curve = curve;
      const lp = filter(ctx, 'lowpass', 400, 2);
      const fire = osc(ctx, 'sawtooth', 40); const fireG = gain(ctx, 0.5);
      const half = osc(ctx, 'square', 20); const halfG = gain(ctx, 0.25); // uneven firing "burble"
      fire.connect(fireG); half.connect(halfG);
      fireG.connect(shaper); halfG.connect(shaper);
      chain(shaper, lp, bus);
      const n = noise(ctx); const nF = filter(ctx, 'bandpass', 150, 1); const nG = gain(ctx, 0.1); chain(n, nF, nG, bus);
      const gears = [0, 25, 50, 80, 115, 160]; // km/h at each upshift
      return {
        update(s) {
          let g = 0; while (g < gears.length - 2 && s.speed > gears[g + 1]) g++;
          const span = gears[g + 1] - gears[g];
          const frac = clamp((s.speed - gears[g]) / span, 0, 1.3);
          const rpm = s.speed < 2 ? 800 + s.load * 2500 : 1500 + frac * 4000 + s.load * 400;
          const fireHz = rpm / 60 * 4; // a V8 fires 4 times per revolution
          set(fire.frequency, fireHz, s.now, 0.04);
          set(half.frequency, fireHz / 2, s.now, 0.04);
          set(lp.frequency, 250 + rpm * 0.15 + s.load * 1500, s.now);
          set(bus.gain, 0.18 + s.load * 0.14 + rpm / 60000, s.now);
          set(nF.frequency, fireHz, s.now);
        },
        stop() { stopAll([fire, half, n, bus]); }
      };
    }
  });

  // 5. Steam train: chuffs timed to wheel turns, plus a whistle when you floor it.
  packs.push({
    id: 'steam', name: 'Steam train', desc: 'Chuffs and a whistle',
    create(ctx, out) {
      const bus = gain(ctx, 2.2); bus.connect(out);
      const buf = noiseBuffer(ctx, 1);
      const hissSrc = noise(ctx); const hissF = filter(ctx, 'highpass', 3000); const hissG = gain(ctx, 0.015); chain(hissSrc, hissF, hissG, bus);
      const w1 = osc(ctx, 'sine', 587), w2 = osc(ctx, 'sine', 740), w3 = osc(ctx, 'sine', 880);
      const wG = gain(ctx, 0); [w1, w2, w3].forEach(o => o.connect(wG)); wG.connect(bus);
      let count = 0, load = 0, whistleUntil = 0, lastLoad = 0;
      const tick = scheduler(ctx, t => {
        const src = ctx.createBufferSource(); src.buffer = buf;
        const f = filter(ctx, 'bandpass', count % 2 ? 700 : 900, 0.9);
        const g = gain(ctx, 0);
        const peak = (count % 4 === 0 ? 0.9 : 0.6) * (0.5 + load * 0.5);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(peak, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        chain(src, f, g, bus);
        src.start(t, Math.random() * 0.5, 0.25);
        src.onended = () => { g.disconnect(); };
        count++;
      });
      return {
        update(s) {
          load = s.load;
          // 4 chuffs per turn of a 1.8 m driving wheel
          const rev = (s.speed / 3.6) / (Math.PI * 1.8);
          const chuffs = s.speed < 1 ? 0 : clamp(rev * 4, 1.2, 14);
          tick(chuffs ? 1 / chuffs : Infinity);
          if (s.load > 0.8 && lastLoad <= 0.8 && s.now > whistleUntil + 4) whistleUntil = s.now + 1.2;
          lastLoad = s.load;
          set(wG.gain, s.now < whistleUntil ? 0.06 : 0, s.now, 0.05);
          set(hissG.gain, 0.01 + s.brake * 0.08, s.now);
        },
        stop() { stopAll([hissSrc, w1, w2, w3, bus]); }
      };
    }
  });

  // 6. Your own loop: any audio file, sped up and louder with speed.
  packs.push({
    id: 'custom', name: 'Your own loop', desc: 'Pick any audio file',
    create(ctx, out) {
      const bus = gain(ctx, 0.3); bus.connect(out);
      let src = null;
      const buffer = window.CabinTonesCustomBuffer;
      if (buffer) { src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true; src.connect(bus); src.start(); }
      return {
        update(s) {
          if (!src) return;
          set(src.playbackRate, 0.7 + s.speed / 120 + s.load * 0.15, s.now, 0.2);
          set(bus.gain, 0.3 + s.speed / 200 + s.load * 0.3, s.now);
        },
        stop() { stopAll([src, bus].filter(Boolean)); }
      };
    }
  });

  window.CabinTonesPacks = packs;
})();
