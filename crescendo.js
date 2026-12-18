// CabinTones "Crescendo": a piece of music that grows with your speed.
//
// Parked or crawling, a lone flute plays a gentle tune over a soft drone.
// Every speed step adds an instrument, always on the next bar so the music
// never stumbles:
//
//    0 km/h  flute
//    6 km/h  + harp arpeggios
//   14 km/h  + strings and a soft bass
//   24 km/h  + shaker and a soft kick
//   34 km/h  + a full drum groove and a walking bass
//   46 km/h  + horn swells and taiko drums
//   60 km/h  + epic: supersaw chords, horn stabs, a lead doubling the flute,
//              snare rolls into every phrase
//   75 km/h  + the banger: four-on-the-floor kick, claps, rolling sidechained
//              bass and a crash on every phrase
//
// The tempo climbs from 92 to 128 BPM with speed, and a noise riser swells as
// you approach the next step. Everything is synthesized live with the Web
// Audio API on a sample-accurate step sequencer, like the other packs.

(function () {
  const packs = window.CabinTonesPacks;
  if (!packs) return;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
  const G = (ctx, v = 0) => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const F = (ctx, type, f, q = 0.7) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
  const O = (ctx, type, f) => { const n = ctx.createOscillator(); n.type = type; n.frequency.value = f; n.start(); return n; };
  const kill = n => { try { n.stop && n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} };

  function noiseBuffer(ctx, secs) {
    const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * secs), ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function reverbIR(ctx, secs) {
    const len = Math.round(ctx.sampleRate * secs), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    return b;
  }
  function distCurve(k) {
    const c = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) { const x = i / 1024 - 1; c[i] = Math.tanh(x * k) / Math.tanh(k); }
    return c;
  }

  // Speed (km/h) where each layer comes in. Level = how many have been passed.
  const STEPS = [6, 14, 24, 34, 46, 60, 75]; // every layer is in by 75 km/h, so nothing rewards going faster
  const HYST = 4; // drop a level only this far below its step

  // D minor, the epic i - VI - III - VII: Dm, Bb, F, C.
  const BASS = [38, 34, 41, 36];
  const PAD = [[57, 62, 65, 69], [58, 62, 65, 70], [57, 60, 65, 69], [55, 60, 64, 67]];
  const ARP = [[62, 65, 69, 74, 77, 74, 69, 65], [58, 62, 65, 70, 74, 70, 65, 62], [60, 65, 69, 72, 77, 72, 69, 65], [60, 64, 67, 72, 76, 72, 67, 64]];
  // Eight-bar flute tune: [step in bar, MIDI note, length in 16ths].
  const TUNE = [
    [[0, 69, 4], [4, 74, 4], [8, 76, 2], [10, 77, 6]],
    [[0, 77, 4], [4, 76, 2], [6, 74, 2], [8, 70, 8]],
    [[0, 72, 4], [4, 77, 4], [8, 81, 6], [14, 79, 2]],
    [[0, 79, 6], [6, 76, 2], [8, 72, 8]],
    [[0, 69, 2], [2, 74, 2], [4, 77, 4], [8, 81, 4], [12, 79, 2], [14, 77, 2]],
    [[0, 74, 6], [6, 77, 2], [8, 82, 8]],
    [[0, 81, 4], [4, 79, 2], [6, 77, 2], [8, 76, 4], [12, 72, 4]],
    [[0, 76, 6], [6, 79, 2], [8, 74, 8]],
  ];

  const pack = {
    id: 'crescendo', name: 'Crescendo', desc: 'A flute at a crawl, an epic banger at full speed',
    icon: '<path d="M2.8 14.6 13.4 4a2 2 0 0 1 2.8 2.8L5.6 17.4a2 2 0 0 1-2.8-2.8z"/><path d="M7.4 12.6h.01M9.9 10.1h.01M12.4 7.6h.01"/><path d="M13 20.5v-2M16.5 20.5v-4.5M20 20.5V13"/>',
    create(ctx, out) {
      const bus = G(ctx, 0.62); bus.connect(out);
      const verb = ctx.createConvolver(); verb.buffer = reverbIR(ctx, 2.8);
      const verbIn = G(ctx, 1), verbOut = G(ctx, 0.4); verbIn.connect(verb); verb.connect(verbOut); verbOut.connect(bus);
      const nz = noiseBuffer(ctx, 2);
      const live = new Set();
      const persistent = [];
      const keep = (...n) => { persistent.push(...n); return n[0]; };

      // Sidechain: everything melodic goes through `pump`, which ducks under
      // the banger kick. Drums go straight to the bus.
      const pump = keep(G(ctx, 1)); pump.connect(bus);

      // Run a little one-shot graph; the first node returned must be a source
      // with a stop time, and everything is cleaned up when it ends.
      function shot(build) {
        const nodes = build();
        nodes.forEach(n => live.add(n));
        nodes[0].onended = () => nodes.forEach(n => { live.delete(n); try { n.disconnect(); } catch (e) {} });
      }
      function send(node, dry, wet) {
        node.connect(dry);
        if (wet > 0) { const w = G(ctx, wet); node.connect(w); w.connect(verbIn); return w; }
        return null;
      }

      // ---------- instruments ----------
      // Flute: soft sine with a little 2nd and 3rd harmonic, breath noise and
      // a chiff on the attack, and vibrato that fades in on long notes.
      const fluteBus = keep(G(ctx, 1)); fluteBus.connect(pump);
      const fluteWet = keep(G(ctx, 0.45)); fluteBus.connect(fluteWet); fluteWet.connect(verbIn);
      function flute(t, midi, len, amp) {
        shot(() => {
          const f = mtof(midi), end = t + len;
          const env = G(ctx, 0);
          env.gain.setValueAtTime(0, t);
          env.gain.linearRampToValueAtTime(amp * 1.15, t + 0.05);
          env.gain.linearRampToValueAtTime(amp, t + 0.14);
          env.gain.setValueAtTime(amp, Math.max(t + 0.14, end - 0.06));
          env.gain.linearRampToValueAtTime(0, end + 0.14);
          const o1 = ctx.createOscillator(); o1.frequency.value = f;
          const o2 = ctx.createOscillator(); o2.frequency.value = f * 2; const g2 = G(ctx, 0.14);
          const o3 = ctx.createOscillator(); o3.frequency.value = f * 3; const g3 = G(ctx, 0.04);
          const lfo = ctx.createOscillator(); lfo.frequency.value = 5 + Math.random() * 0.6;
          const vib = G(ctx, 0);
          vib.gain.setValueAtTime(0, t); vib.gain.setValueAtTime(0, t + 0.22); vib.gain.linearRampToValueAtTime(len > 0.5 ? 14 : 5, t + 0.7);
          lfo.connect(vib); [o1, o2, o3].forEach(o => vib.connect(o.detune));
          const br = ctx.createBufferSource(); br.buffer = nz;
          const bf = F(ctx, 'bandpass', f * 1.5, 1.4), bg = G(ctx, 0);
          bg.gain.setValueAtTime(0, t); bg.gain.linearRampToValueAtTime(amp * 0.5, t + 0.02);
          bg.gain.exponentialRampToValueAtTime(amp * 0.07, t + 0.12);
          bg.gain.setValueAtTime(amp * 0.07, Math.max(t + 0.12, end)); bg.gain.linearRampToValueAtTime(0, end + 0.14);
          o1.connect(env); o2.connect(g2); g2.connect(env); o3.connect(g3); g3.connect(env);
          br.connect(bf); bf.connect(bg); bg.connect(env);
          env.connect(fluteBus);
          const stopAt = end + 0.2;
          [o1, o2, o3, lfo].forEach(o => { o.start(t); o.stop(stopAt); });
          br.start(t, Math.random(), stopAt - t);
          return [o1, o2, o3, lfo, br, env, g2, g3, vib, bf, bg];
        });
      }

      // Harp: plucked triangle with a fast-closing filter.
      const harpBus = keep(G(ctx, 0)); harpBus.connect(pump);
      const harpWet = keep(G(ctx, 0.35)); harpBus.connect(harpWet); harpWet.connect(verbIn);
      function harp(t, midi, amp, decay = 1.4) {
        shot(() => {
          const f = mtof(midi);
          const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
          const o2 = ctx.createOscillator(); o2.frequency.value = f * 2; const g2 = G(ctx, 0.25);
          const lp = F(ctx, 'lowpass', 1, 0.9); lp.frequency.setValueAtTime(f * 8, t); lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + decay * 0.6);
          const env = G(ctx, 0); env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(amp, t + 0.004); env.gain.exponentialRampToValueAtTime(0.0005, t + decay);
          o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(env); env.connect(harpBus);
          o.start(t); o.stop(t + decay + 0.05); o2.start(t); o2.stop(t + decay + 0.05);
          return [o, o2, g2, lp, env];
        });
      }

      // Strings pad: four voices of two detuned saws, always running.
      const padF = keep(F(ctx, 'lowpass', 500, 0.8)), padG = keep(G(ctx, 0));
      padF.connect(padG); padG.connect(pump); const padWet = keep(G(ctx, 0.5)); padG.connect(padWet); padWet.connect(verbIn);
      const padOsc = PAD[0].map(m => [-7, 7].map(d => { const o = keep(O(ctx, 'sawtooth', mtof(m))); o.detune.value = d + (Math.random() - 0.5) * 4; o.connect(padF); return o; }));

      // Supersaw: the same chords an octave up, wide and bright, for the epic part.
      const sawF = keep(F(ctx, 'lowpass', 3200, 0.6)), sawG = keep(G(ctx, 0));
      sawF.connect(sawG); sawG.connect(pump); const sawWet = keep(G(ctx, 0.35)); sawG.connect(sawWet); sawWet.connect(verbIn);
      const sawOsc = PAD[0].map(m => [-22, 0, 22].map(d => { const o = keep(O(ctx, 'sawtooth', mtof(m + 12))); o.detune.value = d; o.connect(sawF); return o; }));

      // Bass: sub sine plus a saw, through a filter, a clean path and a
      // distorted path. Notes are gain envelopes on bassEnv.
      const bSub = keep(O(ctx, 'sine', mtof(BASS[0]))), bSaw = keep(O(ctx, 'sawtooth', mtof(BASS[0])));
      const bSubG = keep(G(ctx, 0.8)), bSawG = keep(G(ctx, 0.5)), bassF = keep(F(ctx, 'lowpass', 300, 3));
      bSub.connect(bSubG); bSaw.connect(bSawG); bSubG.connect(bassF); bSawG.connect(bassF);
      const bassEnv = keep(G(ctx, 0)), bClean = keep(G(ctx, 1)), bDirty = keep(G(ctx, 0)), bShape = keep(ctx.createWaveShaper());
      bShape.curve = distCurve(4); bShape.oversample = '2x';
      const bPost = keep(F(ctx, 'lowpass', 2500, 0.7));
      bassF.connect(bassEnv); bassEnv.connect(bClean); bassEnv.connect(bShape); bShape.connect(bDirty);
      bClean.connect(bPost); bDirty.connect(bPost); bPost.connect(pump);
      function bassNote(t, len, amp, open) {
        bassEnv.gain.cancelScheduledValues(t);
        bassEnv.gain.setTargetAtTime(amp, t, 0.003);
        bassEnv.gain.setTargetAtTime(0, t + len * 0.85, 0.025);
        bassF.frequency.cancelScheduledValues(t);
        bassF.frequency.setValueAtTime(open, t);
        bassF.frequency.exponentialRampToValueAtTime(Math.max(90, open * 0.35), t + len);
      }

      // Horn section: three saws per chord note through a slowly opening filter.
      const hornBus = keep(G(ctx, 1)); hornBus.connect(pump);
      const hornWet = keep(G(ctx, 0.4)); hornBus.connect(hornWet); hornWet.connect(verbIn);
      function horn(t, notes, len, amp, attack) {
        shot(() => {
          const env = G(ctx, 0), lp = F(ctx, 'lowpass', 300, 1.5);
          env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(amp, t + attack);
          env.gain.setValueAtTime(amp, Math.max(t + attack, t + len - 0.08)); env.gain.linearRampToValueAtTime(0, t + len + 0.15);
          lp.frequency.setValueAtTime(300, t); lp.frequency.exponentialRampToValueAtTime(2400, t + attack + 0.05);
          lp.frequency.exponentialRampToValueAtTime(900, t + len + 0.1);
          const oscs = [];
          notes.forEach(m => [-6, 6].forEach(d => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = d; o.connect(lp); oscs.push(o); }));
          lp.connect(env); env.connect(hornBus);
          oscs.forEach(o => { o.start(t); o.stop(t + len + 0.2); });
          return [...oscs, lp, env];
        });
      }

      // Lead: the tune on a bright detuned saw, doubling the flute.
      const leadBus = keep(G(ctx, 1)); leadBus.connect(pump);
      const leadWet = keep(G(ctx, 0.3)); leadBus.connect(leadWet); leadWet.connect(verbIn);
      function lead(t, midi, len, amp, bright) {
        shot(() => {
          const f = mtof(midi), env = G(ctx, 0), lp = F(ctx, 'lowpass', bright, 1.2);
          env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(amp, t + 0.012);
          env.gain.setTargetAtTime(amp * 0.7, t + 0.05, 0.15);
          env.gain.setValueAtTime(amp * 0.7, Math.max(t + 0.06, t + len - 0.04)); env.gain.linearRampToValueAtTime(0, t + len + 0.08);
          const oscs = [-12, 0, 12].map(d => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d; o.connect(lp); return o; });
          const sq = ctx.createOscillator(); sq.type = 'square'; sq.frequency.value = f / 2; const sqG = G(ctx, 0.35); sq.connect(sqG); sqG.connect(lp);
          lp.connect(env); env.connect(leadBus);
          [...oscs, sq].forEach(o => { o.start(t); o.stop(t + len + 0.12); });
          return [...oscs, sq, sqG, lp, env];
        });
      }

      // ---------- drums (straight to the bus, so they are never ducked) ----------
      function kick(t, amp, hard) {
        shot(() => {
          const o = ctx.createOscillator(), g = G(ctx, 0), sh = ctx.createWaveShaper(); sh.curve = distCurve(hard ? 3 : 1.2);
          o.frequency.setValueAtTime(hard ? 180 : 130, t); o.frequency.exponentialRampToValueAtTime(hard ? 48 : 55, t + 0.08); o.frequency.exponentialRampToValueAtTime(40, t + 0.4);
          g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.003); g.gain.exponentialRampToValueAtTime(0.001, t + (hard ? 0.5 : 0.32));
          o.connect(sh); sh.connect(g); g.connect(bus); o.start(t); o.stop(t + 0.55);
          const c = ctx.createBufferSource(); c.buffer = nz; const cf = F(ctx, 'highpass', 2500), cg = G(ctx, 0);
          cg.gain.setValueAtTime((hard ? 0.3 : 0.08) * amp, t); cg.gain.exponentialRampToValueAtTime(0.001, t + 0.015);
          c.connect(cf); cf.connect(cg); cg.connect(bus); c.start(t, Math.random(), 0.03);
          return [o, g, sh, c, cf, cg];
        });
      }
      function snare(t, amp, wet = 0.3, tight = 1) {
        shot(() => {
          const n = ctx.createBufferSource(); n.buffer = nz;
          const f = F(ctx, 'bandpass', 2000, 0.7), g = G(ctx, 0);
          g.gain.setValueAtTime(0.5 * amp, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2 * tight);
          const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(230, t); o.frequency.exponentialRampToValueAtTime(170, t + 0.06);
          const og = G(ctx, 0); og.gain.setValueAtTime(0.4 * amp, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
          n.connect(f); f.connect(g); send(g, bus, wet); o.connect(og); og.connect(bus);
          n.start(t, Math.random(), 0.3); o.start(t); o.stop(t + 0.12);
          return [n, f, g, o, og];
        });
      }
      function clap(t, amp) {
        shot(() => {
          const n = ctx.createBufferSource(); n.buffer = nz; const f = F(ctx, 'bandpass', 1300, 1.1), g = G(ctx, 0);
          [0, 0.011, 0.022].forEach(d => { g.gain.setValueAtTime(0.45 * amp, t + d); g.gain.exponentialRampToValueAtTime(0.05, t + d + 0.009); });
          g.gain.setValueAtTime(0.4 * amp, t + 0.033); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
          n.connect(f); f.connect(g); send(g, bus, 0.5); n.start(t, Math.random(), 0.3);
          return [n, f, g];
        });
      }
      function hat(t, amp, open) {
        shot(() => {
          const n = ctx.createBufferSource(); n.buffer = nz; const f = F(ctx, 'highpass', 7800), g = G(ctx, 0);
          g.gain.setValueAtTime(0.14 * amp, t); g.gain.exponentialRampToValueAtTime(0.001, t + (open ? 0.25 : 0.04));
          n.connect(f); f.connect(g); g.connect(bus); n.start(t, Math.random(), 0.3);
          return [n, f, g];
        });
      }
      function shaker(t, amp) {
        shot(() => {
          const n = ctx.createBufferSource(); n.buffer = nz; const f = F(ctx, 'bandpass', 6000, 1.5), g = G(ctx, 0);
          g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12 * amp, t + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
          n.connect(f); f.connect(g); send(g, bus, 0.15); n.start(t, Math.random(), 0.12);
          return [n, f, g];
        });
      }
      function taiko(t, amp, pitch = 1) {
        shot(() => {
          const o = ctx.createOscillator(), g = G(ctx, 0);
          o.frequency.setValueAtTime(110 * pitch, t); o.frequency.exponentialRampToValueAtTime(52 * pitch, t + 0.25);
          g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.75 * amp, t + 0.004); g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
          const n = ctx.createBufferSource(); n.buffer = nz; const nf = F(ctx, 'lowpass', 900, 1), ng = G(ctx, 0);
          ng.gain.setValueAtTime(0.35 * amp, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
          o.connect(g); send(g, bus, 0.6); n.connect(nf); nf.connect(ng); send(ng, bus, 0.6);
          o.start(t); o.stop(t + 0.75); n.start(t, Math.random(), 0.15);
          return [o, g, n, nf, ng];
        });
      }
      function crash(t, amp) {
        shot(() => {
          const n = ctx.createBufferSource(); n.buffer = nz; const hp = F(ctx, 'highpass', 4500), g = G(ctx, 0);
          g.gain.setValueAtTime(0.32 * amp, t); g.gain.exponentialRampToValueAtTime(0.001, t + 2.2);
          n.connect(hp); hp.connect(g); send(g, bus, 0.4); n.start(t); n.stop(t + 2.3);
          return [n, hp, g];
        });
      }
      // Entering the top level: sub boom, crash and a long reverb tail.
      function impact(t) {
        shot(() => {
          const o = ctx.createOscillator(), g = G(ctx, 0);
          o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(30, t + 1.5);
          g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.9);
          o.connect(g); g.connect(bus); o.start(t); o.stop(t + 2);
          return [o, g];
        });
        crash(t, 1.4);
      }
      // A soft bell when a gentle layer arrives.
      function chime(t, midi) { harp(t, midi + 12, 0.08, 2.5); harp(t + 0.09, midi + 19, 0.05, 2.5); }

      // Riser: swells as you close in on the next level.
      const rs = keep(ctx.createBufferSource()); rs.buffer = nz; rs.loop = true; rs.start();
      const rF = keep(F(ctx, 'bandpass', 500, 2)), rG = keep(G(ctx, 0));
      rs.connect(rF); rF.connect(rG); send(rG, bus, 0.6);

      function duck(t, dur) {
        pump.gain.cancelScheduledValues(t);
        pump.gain.setValueAtTime(0.25, t);
        pump.gain.linearRampToValueAtTime(1, t + dur * 0.85);
      }

      // ---------- song ----------
      let level = 0, step = 0, nextT = ctx.currentTime + 0.12, speed = 0, load = 0;

      function targetLevel() {
        let l = level;
        while (l < STEPS.length && speed >= STEPS[l]) l++;
        while (l > 0 && speed < STEPS[l - 1] - HYST) l--;
        return l;
      }

      function playStep(t, dur) {
        const pos = step % 16, bar = Math.floor(step / 16), chord = bar % 4, phraseBar = bar % 4;

        if (pos === 0) {
          // New bar: change level (only on bar lines), chords and bass note.
          const prev = level; level = targetLevel();
          if (level > prev) {
            if (level === 7) impact(t);
            else if (level >= 4) crash(t, 0.5 + level * 0.08);
            else chime(t, PAD[chord][3]);
          }
          const bl = t, glide = 0.04;
          padOsc.forEach((pair, i) => pair.forEach(o => o.frequency.setTargetAtTime(mtof(PAD[chord][i]), bl, glide)));
          sawOsc.forEach((tri, i) => tri.forEach(o => o.frequency.setTargetAtTime(mtof(PAD[chord][i] + 12), bl, glide)));
          bSub.frequency.setValueAtTime(mtof(BASS[chord]), t);
          bSaw.frequency.setValueAtTime(mtof(BASS[chord] + 12), t);

          // Layer levels for this bar.
          const fade = 0.35;
          harpBus.gain.setTargetAtTime(level >= 1 ? 1 : 0, t, fade);
          padG.gain.setTargetAtTime([0.012, 0.015, 0.05, 0.055, 0.06, 0.065, 0.06, 0.05][level], t, 0.8);
          padF.frequency.setTargetAtTime([350, 450, 900, 1100, 1400, 1800, 2400, 3000][level], t, 0.8);
          sawG.gain.setTargetAtTime(level >= 7 ? 0.045 : level >= 6 ? 0.03 : 0, t, 0.5);
          fluteBus.gain.setTargetAtTime([1, 1, 1, 1.05, 1.15, 1.25, 1.3, 1.35][level], t, 0.3);
          bClean.gain.setTargetAtTime(level >= 7 ? 0.4 : 1, t, 0.1);
          bDirty.gain.setTargetAtTime(level >= 7 ? 0.5 : level >= 6 ? 0.2 : 0, t, 0.1);
          if (level < 7) pump.gain.setTargetAtTime(1, t, 0.05);
        }

        // Flute: the tune, every level.
        const notes = TUNE[bar % 8];
        notes.forEach(([s, m, l]) => {
          if (s !== pos) return;
          flute(t, m, l * dur, level >= 4 ? 0.2 : 0.17);
          if (level >= 6) lead(t, m, l * dur, level >= 7 ? 0.08 : 0.045, level >= 7 ? 4200 : 2000);
        });

        // Harp: 8th-note arpeggios, 16ths from the epic level.
        if (level >= 1) {
          const sixteenths = level >= 6;
          if (sixteenths || pos % 2 === 0) {
            const idx = sixteenths ? pos % 8 : (pos / 2) % 8;
            harp(t, ARP[chord][idx], (pos % 4 === 0 ? 0.13 : 0.09) * (level >= 6 ? 0.8 : 1), level >= 6 ? 0.6 : 1.4);
          }
        }
        // Level 0 only: a sparse plucked bass note to anchor the flute.
        if (level === 0 && pos === 0) harp(t, BASS[chord] + 24, 0.07, 2.5);

        // Bass.
        if (level >= 2 && level <= 3 && pos === 0) bassNote(t, dur * 15, 0.22, 220);
        if (level >= 4 && level <= 6) {
          const hits = level === 4 ? [0, 6, 8, 14] : [0, 2, 4, 6, 8, 10, 12, 14];
          if (hits.includes(pos)) bassNote(t, dur * 1.8, 0.3, 300 + level * 90);
        }
        if (level >= 7 && pos % 4 !== 0) bassNote(t, dur * 0.9, 0.36, 1400);

        // Percussion.
        if (level >= 3) {
          if (pos % 2 === 0) shaker(t, pos % 4 === 2 ? 1 : 0.6);
          if (level === 3 && (pos === 0 || pos === 8)) kick(t, 0.5, false);
        }
        if (level >= 4 && level <= 6) {
          if (pos === 0 || pos === 10 || (level >= 5 && pos === 8)) kick(t, 0.75, false);
          if (pos === 4 || pos === 12) snare(t, level >= 6 ? 0.85 : 0.65, 0.3);
          if (pos % 2 === 0) hat(t, pos % 4 === 2 ? 0.8 : 0.45, false);
        }
        if (level >= 7) {
          if (pos % 4 === 0) { kick(t, 1, true); duck(t, dur * 4); }
          if (pos === 4 || pos === 12) { clap(t, 1); snare(t, 0.6, 0.35); }
          hat(t, pos % 4 === 2 ? 1 : 0.4, pos % 4 === 2);
          if (pos === 0 && bar % 4 === 0) crash(t, 0.8);
        }
        if (level >= 5) {
          // Taiko: big, booming, in the epic 3-3-2 rhythm.
          const pat = level >= 7 ? [] : level >= 6 ? [0, 3, 6, 8, 11, 14] : [0, 6, 12];
          if (pat.includes(pos)) taiko(t, pos === 0 ? 1 : 0.7, pos === 0 ? 0.9 : 1);
          if (level >= 7 && phraseBar === 3 && (pos === 8 || pos === 11 || pos === 14)) taiko(t, 0.8, 1);
        }
        // Snare roll into each four-bar phrase.
        if (level >= 6 && phraseBar === 3 && pos >= 8) snare(t, 0.25 + (pos - 8) * 0.07, 0.25, 0.6);

        // Horns: long swells at 55, punchy 3-3-2 stabs from 70.
        if (level === 5 && pos === 0) horn(t, PAD[chord].slice(0, 3).map(m => m - 12), dur * 15, 0.05, 0.5);
        if (level >= 6 && (pos === 0 || pos === 6 || pos === 12)) horn(t, PAD[chord].slice(0, 3).map(m => m - 12), dur * (pos === 12 ? 3.5 : 4.5), level >= 7 ? 0.06 : 0.05, 0.02);

        step++;
      }

      return {
        update(s) {
          speed = s.speed; load = s.load;
          const now = s.now;
          const bpm = 92 + clamp(speed, 0, 80) * 0.45; // tops out at 80 km/h too
          const dur = 60 / bpm / 4;

          // Riser: grows over the last 6 km/h before the next level, louder when accelerating.
          let prox = 0;
          if (level < STEPS.length) prox = clamp(1 - (STEPS[level] - speed) / 6, 0, 1);
          const rAmp = prox * prox * (level >= 3 ? 0.09 : 0.03) * (0.4 + 0.6 * clamp(load * 2, 0, 1));
          rG.gain.setTargetAtTime(rAmp, now, 0.15);
          rF.frequency.setTargetAtTime(500 + prox * prox * 7000, now, 0.15);

          // Sequencer: schedule every 16th that falls within the next 150 ms.
          if (nextT < now) nextT = now + 0.02;
          while (nextT < now + 0.15) { playStep(nextT, dur); nextT += dur; }
          return {};
        },
        stop() {
          persistent.forEach(kill);
          kill(bus);
          live.forEach(kill);
          live.clear();
        }
      };
    }
  };

  // Sit right after Bass drop if it is there, otherwise before "Your own loop".
  const after = packs.findIndex(p => p.id === 'bassdrop');
  if (after >= 0) packs.splice(after + 1, 0, pack);
  else packs.splice(Math.max(0, packs.findIndex(p => p.id === 'custom')), 0, pack);
})();
