// CabinTones "Real recordings" packs: engines built from real recorded engine
// sounds instead of synthesis.
//
// Each pack has a few short seamless loops, each recorded (or held) at one
// known RPM. A small gearbox model turns speed into RPM. Every loop plays all
// the time at playbackRate = rpm / loop rpm, and the two loops nearest the
// current RPM are crossfaded with equal power, so the sound moves smoothly from
// one recording to the next as you speed up. Packs that have separate
// "on throttle" and "off throttle" loops (the dyno pack) also crossfade those by
// throttle; the others darken and drop in level when you lift.
//
// Letting go after a pull fires real recorded backfires, unless the Pops switch
// is off. Files load from recordings/ the first time a pack is picked.
// Sources and licences of every file: recordings/SOURCES.md (all CC0).

(function () {
  const packs = window.CabinTonesPacks;
  if (!packs) return;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const set = (p, v, now, t = 0.05) => p.setTargetAtTime(v, now, t);
  const popsOn = () => (window.CabinTonesSettings || {}).pops !== false;
  const DIR = 'recordings/';

  // ---------- loading ----------

  function decode(ctx, data) {
    return new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(data, resolve, reject); // callback form for older Safari
      if (p && p.then) p.then(resolve, reject);
    });
  }
  function load(ctx, file) {
    const cache = ctx.__ctRec || (ctx.__ctRec = {});
    if (!cache[file]) {
      cache[file] = fetch(DIR + file)
        .then(r => { if (!r.ok) throw new Error(file + ': ' + r.status); return r.arrayBuffer(); })
        .then(b => decode(ctx, b));
      cache[file].catch(() => { delete cache[file]; }); // let a later pick retry
    }
    return cache[file];
  }

  // Several source loops jump at their seam (the last sample does not lead into
  // the first), which clicks every time the loop wraps. This rebuilds each loop
  // so its end crossfades into its own beginning: the tail of the recording is
  // blended over the samples that came just before the loop's new start point.
  function seamless(ctx, buf) {
    const n = buf.length, x = Math.min(Math.round(buf.sampleRate * 0.08), Math.floor(n / 4));
    const L = n - x, out = ctx.createBuffer(1, L, buf.sampleRate);
    const d = buf.getChannelData(0), o = out.getChannelData(0);
    for (let j = 0; j < L - x; j++) o[j] = d[x + j];
    for (let k = 0; k < x; k++) {
      const t = (k + 0.5) / x, fadeIn = Math.sin(t * Math.PI / 2), fadeOut = Math.cos(t * Math.PI / 2);
      o[L - x + k] = d[n - x + k] * fadeOut + d[k] * fadeIn;
    }
    return out;
  }
  function loadLoop(ctx, file) {
    const cache = ctx.__ctRecLoop || (ctx.__ctRecLoop = {});
    if (!cache[file]) {
      cache[file] = load(ctx, file).then(b => seamless(ctx, b));
      cache[file].catch(() => { delete cache[file]; });
    }
    return cache[file];
  }

  const BANGS = ['bf1.mp3', 'bf2.mp3', 'bf3.mp3', 'bf4.mp3'];

  // Each loop is played by two voices. Every second or so the idle voice starts
  // at a random point in the recording and takes over with a short crossfade,
  // so the same stretch never comes round at a fixed rhythm and the ear cannot
  // lock on to the loop.
  function voices(ctx, buf, dest, rate, nodes) {
    const v = [0, 1].map(() => { const g = ctx.createGain(); g.gain.value = 0; g.connect(dest); nodes.push(g); return { g, src: null }; });
    let cur = 0, next = 0, r = rate;
    const XF = Math.min(0.12, buf.duration / 5);
    // Equal-power curves: the two voices are unrelated, so this keeps the level steady.
    const UP = new Float32Array(32).map((_, i) => Math.sin(i / 31 * Math.PI / 2));
    const DOWN = UP.slice().reverse();
    function swap(t) {
      const a = v[cur], b = v[1 - cur];
      const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
      s.playbackRate.value = r; s.connect(b.g);
      s.start(t, Math.random() * buf.duration);
      b.g.gain.cancelScheduledValues(t); b.g.gain.setValueCurveAtTime(UP, t, XF);
      if (a.src) {
        a.g.gain.cancelScheduledValues(t); a.g.gain.setValueCurveAtTime(DOWN, t, XF);
        const old = a.src; old.stop(t + XF + 0.02);
        old.onended = () => { try { old.disconnect(); } catch (e) {} };
      }
      b.src = s; cur = 1 - cur;
      // Longer recordings can run longer before the next jump.
      next = t + Math.max(XF * 4, Math.min(2.5, buf.duration * (0.6 + Math.random() * 0.8)));
    }
    swap(ctx.currentTime + 0.03);
    return {
      update(now, rate) {
        r = rate;
        v.forEach(x => { if (x.src) x.src.playbackRate.setTargetAtTime(rate, now, 0.03); });
        if (now >= next) swap(now + 0.01);
      },
      stop() { v.forEach(x => { if (x.src) { try { x.src.stop(); } catch (e) {} try { x.src.disconnect(); } catch (e) {} } }); }
    };
  }

  // ---------- the engine ----------

  function build(ctx, out, spec) {
    // Keep the engine close to the RPMs it was actually recorded at: pitching a
    // loop far above its recording makes it sound sped-up rather than revved.
    const rpms = spec.loops.map(l => l.rpm);
    const topRpm = Math.min(spec.maxRpm, Math.max(...rpms) * (spec.stretch || 1.45));
    const idleRpm = Math.max(spec.idle, Math.min(...rpms) * 0.7);
    spec = Object.assign({}, spec, {
      maxRpm: topRpm, idle: idleRpm,
      upHigh: Math.min(spec.upHigh, topRpm * 0.97), upLow: Math.min(spec.upLow, topRpm * 0.8),
    });
    const nodes = [];
    const bus = ctx.createGain(); bus.gain.value = 0; bus.connect(out);
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 6000; tone.Q.value = 0.5;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = spec.hp || 25; hp.Q.value = 0.7;
    hp.connect(tone); tone.connect(bus);
    const popBus = ctx.createGain(); popBus.gain.value = spec.popLevel || 0.45; popBus.connect(out); // backfires sit under the engine
    nodes.push(bus, tone, hp, popBus);

    // Loops grouped by throttle: 'on', 'off' or 'any'.
    const groups = {};
    spec.loops.forEach(l => {
      const g = l.load || 'any';
      (groups[g] = groups[g] || { list: [], gain: null }).list.push(Object.assign({}, l));
    });
    for (const k in groups) {
      const g = groups[k];
      g.list.sort((a, b) => a.rpm - b.rpm);
      g.gain = ctx.createGain(); g.gain.value = k === 'off' ? 1 : k === 'on' ? 0 : 1;
      g.gain.connect(hp); nodes.push(g.gain);
      g.list.forEach(l => { l.mix = ctx.createGain(); l.mix.gain.value = 0; l.mix.connect(g.gain); nodes.push(l.mix); });
    }

    let stopped = false, ready = false, bangs = null;
    const st = { rpm: spec.idle, gear: 0, lastShift: -9, cutUntil: 0, lastNow: null, thr: 0, wander: 0, wTarget: 0 };
    let pullStart = null, prevLoad = 0, lastPop = -9;

    const players = [];
    Promise.all(spec.loops.map(l => loadLoop(ctx, l.file))).then(() => {
      if (stopped) return;
      const tasks = [];
      for (const k in groups) groups[k].list.forEach(l => tasks.push(loadLoop(ctx, l.file).then(buf => {
        if (stopped) return;
        l.player = voices(ctx, buf, l.mix, clamp(st.rpm / l.rpm, 0.25, 4), nodes);
        players.push(l.player);
      })));
      return Promise.all(tasks).then(() => { ready = !stopped; });
    }).then(() => {
      if (stopped) return;
      const t0 = ctx.currentTime + 0.03;
      bus.gain.setTargetAtTime(spec.level || 0.8, t0, 0.25); // like turning the key
    }).catch(() => {
      // Offline or a missing file: stay silent, but say so instead of seeming broken.
      if (!stopped) window.dispatchEvent(new CustomEvent('cabintones:problem', { detail: 'Could not load the recordings. Check the connection and pick the sound again.' }));
    });
    Promise.all(BANGS.map(f => load(ctx, f))).then(b => { bangs = b; }).catch(() => {});

    // Equal-power crossfade across a group's loops in log-RPM.
    // spec.xfade (optional) narrows each crossfade to the first part of the gap
    // between two loops (a ratio, like 1.5), so a loop is never pitched far
    // above its recording when the next loop is a long way up.
    function weights(list, rpm) {
      const w = list.map(() => 0);
      if (rpm <= list[0].rpm) w[0] = 1;
      else if (rpm >= list[list.length - 1].rpm) w[list.length - 1] = 1;
      else for (let i = 0; i < list.length - 1; i++) {
        const a = list[i].rpm, b = list[i + 1].rpm;
        if (rpm >= a && rpm <= b) {
          const t = clamp(Math.log(rpm / a) / Math.log(spec.xfade ? Math.min(b / a, spec.xfade) : b / a), 0, 1);
          w[i] = Math.cos(t * Math.PI / 2); w[i + 1] = Math.sin(t * Math.PI / 2);
          break;
        }
      }
      return w;
    }

    function fireBangs(t, amt) {
      if (!bangs) return;
      const n = Math.round(clamp(spec.pops[0] + (spec.pops[1] - spec.pops[0]) * (amt - 0.5), spec.pops[0], spec.pops[1]) + Math.random());
      for (let i = 0; i < n; i++) {
        const s = ctx.createBufferSource(); s.buffer = bangs[Math.floor(Math.random() * bangs.length)];
        s.playbackRate.value = 0.85 + Math.random() * 0.4;
        const g = ctx.createGain(); g.gain.value = amt * (0.45 + Math.random() * 0.55) * (1 - 0.5 * i / Math.max(1, n - 1));
        s.connect(g); g.connect(popBus); s.start(t);
        s.onended = () => { try { g.disconnect(); } catch (e) {} };
        t += Math.random() < 0.3 ? 0.03 + Math.random() * 0.04 : 0.1 + Math.random() * 0.22;
      }
    }

    const wheelRpm = (speed, g) => speed / spec.gears[g] * 1000;

    return {
      gear: 1,
      update(s) {
        const now = s.now;
        const dt = st.lastNow == null ? 0.016 : clamp(now - st.lastNow, 0, 0.1);
        st.lastNow = now;
        let thr = clamp(s.load, 0, 1);

        // Gearbox: shift up at high revs (later when pulling hard), down at low revs.
        let g = st.gear, shifted = 0;
        if (s.speed < 1.5) g = 0;
        else if (now - st.lastShift > 0.35) {
          const up = spec.upLow + thr * (spec.upHigh - spec.upLow);
          if (g < spec.gears.length - 1 && wheelRpm(s.speed, g) > up && wheelRpm(s.speed, g + 1) > spec.down * 1.15) { g++; shifted = 1; }
          else if (g > 0 && wheelRpm(s.speed, g) < spec.down) { g--; shifted = -1; }
        }
        if (shifted) { st.lastShift = now; if (shifted > 0 && thr > 0.3 && spec.cut) st.cutUntil = now + spec.cut; }
        st.gear = g;
        const cutting = now < st.cutUntil;
        if (cutting) thr = 0;

        let target = Math.max(spec.idle, wheelRpm(s.speed, g));
        if (g === 0) target = Math.max(target, spec.idle + thr * (spec.launch || 1500));
        target = Math.min(target, spec.maxRpm);
        // Revs fall to the next gear as fast as the gearbox shifts (snappy for a
        // dual-clutch, slow for a torque-converter automatic), and rise on a
        // downshift as the clutch bites.
        const shifting = now - st.lastShift < 0.6;
        const tau = shifting ? (target < st.rpm ? spec.shiftTau : spec.shiftTau * 0.8) : target > st.rpm ? (spec.tauUp || 0.12) : (spec.tauDown || 0.25);
        st.rpm += (target - st.rpm) * (1 - Math.exp(-dt / tau));

        // A little idle hunting so it never sounds frozen.
        if (Math.random() < dt * 3) st.wTarget = Math.random() * 2 - 1;
        st.wander += (st.wTarget - st.wander) * (1 - Math.exp(-dt / 0.4));
        const rpm = st.rpm * (1 + st.wander * 0.012);

        st.thr += (thr - st.thr) * (1 - Math.exp(-dt / (cutting ? 0.02 : 0.08)));
        const th = st.thr;
        const rn = clamp((rpm - spec.idle) / (spec.maxRpm - spec.idle), 0, 1);

        if (ready) {
          for (const k in groups) {
            const grp = groups[k], w = weights(grp.list, rpm);
            grp.list.forEach((l, i) => {
              if (l.player) l.player.update(now, clamp(rpm / l.rpm, 0.25, 4));
              set(l.mix.gain, w[i] * (l.gain || 1), now, 0.04);
            });
          }
          if (groups.on && groups.off) {
            set(groups.on.gain.gain, Math.sqrt(th), now, 0.04);
            set(groups.off.gain.gain, Math.sqrt(1 - th) * (spec.offLevel || 1), now, 0.04);
          }
          // Lifting off darkens and quietens the sound; revs make it louder.
          const lift = groups.on && groups.off ? 0.85 + 0.15 * th : 0.6 + 0.4 * th;
          set(tone.frequency, Math.min(16000, (spec.toneOff || 2200) + th * (spec.toneOn || 9000) + rn * 3000), now, 0.06);
          set(bus.gain, (spec.level || 0.8) * lift * (0.7 + 0.3 * rn) * (cutting ? 0.75 : 1), now, 0.05);
        }

        // Lift-off after a pull: a string of real backfires.
        if (s.load > 0.5) { if (pullStart == null) pullStart = now; }
        else if (s.load < 0.2 && prevLoad >= 0.2 && pullStart != null) {
          const pull = now - pullStart;
          pullStart = null;
          if (pull > 0.25 && popsOn() && now - lastPop > 0.5 && rn > 0.12) {
            lastPop = now;
            fireBangs(now + 0.04, clamp(0.5 + pull / 3 + rn * 0.4, 0.5, 1.4));
          }
        }
        if (s.load < 0.2 && prevLoad < 0.2) pullStart = null;
        prevLoad = s.load;

        this.gear = g + 1;
        return { gear: g + 1, rpm: Math.round(rpm) };
      },
      stop() {
        stopped = true;
        players.forEach(p => p.stop());
        nodes.forEach(n => { try { n.stop && n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} });
      }
    };
  }

  // ---------- the packs ----------
  // rpm: the engine speed each loop was recorded or held at.
  // gears: km/h per 1000 rpm in each gear.

  const real = [
    {
      id: 'rec-flatv8', name: 'Flat-plane V8', desc: 'Recorded Ferrari 360 Spider',
      spec: {
        loops: [{ file: 'v8f_idle.mp3', rpm: 1087 }, { file: 'v8f_rev.mp3', rpm: 1657 }, { file: 'v8f_hi.mp3', rpm: 4342 }],
        idle: 1000, maxRpm: 8500, launch: 2500, gears: [8.9, 13.5, 18.1, 23, 28.3, 34.7], // six-speed F1-style paddle box
        upLow: 3500, upHigh: 8300, down: 2400, cut: 0.15, shiftTau: 0.12, level: 0.8, pops: [3, 8]
      }
    },
    {
      id: 'rec-v10', name: 'V10 supercar', desc: 'Recorded Lamborghini Huracán',
      spec: {
        loops: [{ file: 'v10a_idle.mp3', rpm: 1602 }, { file: 'v10a_rev.mp3', rpm: 3735 }],
        idle: 1000, maxRpm: 8500, launch: 2500, gears: [7, 10, 13.5, 17.5, 22, 27, 33], // seven-speed dual-clutch, shortened so it shifts at road speeds
        // Only two recordings (1,602 and 3,735 rpm): let the high loop stretch further than the
        // others so the V10 can rev past 6,500 rpm, and keep it near that loop while driving.
        upLow: 4200, upHigh: 8300, down: 3000, cut: 0.04, shiftTau: 0.06, level: 0.8, pops: [4, 10], stretch: 1.8, xfade: 1.7
      }
    },
    {
      id: 'rec-muscle', name: 'Muscle V8', desc: 'Recorded Caprice, Ford 460 and Holden V8s',
      spec: {
        loops: [{ file: 'v8x57_idle.mp3', rpm: 805 }, { file: 'v8x57_rev.mp3', rpm: 1444 },
                { file: 'v8xbb_rev.mp3', rpm: 2265 }, { file: 'v8xsc_hi.mp3', rpm: 6478, gain: 0.9 }],
        idle: 750, maxRpm: 5200, launch: 1200, gears: [15, 28, 46, 66], // four-speed automatic
        upLow: 1900, upHigh: 4800, down: 1100, cut: 0, shiftTau: 0.35, tauUp: 0.18, level: 0.85, pops: [3, 7], hp: 22
      }
    },
    {
      id: 'rec-dyno', name: 'Dyno 16-valve four', desc: 'Recorded Mercedes 190E 2.3-16 on a dyno',
      spec: {
        loops: [{ file: '190e_off_idle.mp3', rpm: 1000, load: 'off' }, { file: '190e_off_mid.mp3', rpm: 2430, load: 'off' },
                { file: '190e_off_high.mp3', rpm: 6300, load: 'off' },
                { file: '190e_off_idle.mp3', rpm: 1000, load: 'on' }, { file: '190e_on_mid.mp3', rpm: 2560, load: 'on' },
                { file: '190e_on_high.mp3', rpm: 6210, load: 'on' }],
        idle: 900, maxRpm: 7000, launch: 2000, gears: [7.7, 13.6, 21.5, 29.6, 37], // five-speed manual
        upLow: 2800, upHigh: 6800, down: 1600, cut: 0.25, shiftTau: 0.2, level: 0.85, offLevel: 0.9, toneOff: 5000, toneOn: 8000, pops: [2, 5]
      }
    },
    {
      id: 'rec-boxer', name: 'Boxer four', desc: 'Recorded Subaru WRX and FR-S on a dyno',
      spec: {
        loops: [{ file: 'f4t_idle.mp3', rpm: 722 }, { file: 'f4_rev.mp3', rpm: 5472 }],
        // There is no midrange recording, so this boxer is driven like a rally car: it stays
        // between about 3,300 and 7,000 rpm, near the high loop, and leaves the idle loop
        // quickly instead of pitching it up three or four times.
        idle: 800, maxRpm: 7000, launch: 3200, gears: [5.6, 8.4, 11.6, 15.5, 20.5, 27], // six-speed, short rally ratios
        upLow: 4600, upHigh: 6800, down: 3300, cut: 0.2, shiftTau: 0.15, level: 0.8, pops: [3, 7], xfade: 1.7
      }
    },
    {
      id: 'rec-diesel', name: 'Turbo-diesel pickup', desc: 'Recorded modified Ford F350',
      spec: {
        loops: [{ file: 'd8_idle.mp3', rpm: 602 }, { file: 'd8_rev.mp3', rpm: 1727 }],
        idle: 650, maxRpm: 3300, launch: 500, gears: [14, 25, 38, 54], // four-speed automatic
        upLow: 1700, upHigh: 3000, down: 1000, cut: 0, shiftTau: 0.4, tauUp: 0.25, stretch: 1.6, level: 0.9, pops: [1, 3], hp: 20
      }
    },
    {
      id: 'rec-hillclimb', name: 'Hillclimb V6 racer', desc: 'Recorded formula car at Fairbairn',
      spec: {
        loops: [{ file: 'f1_v6_a.mp3', rpm: 3768 }, { file: 'f1_v6_b.mp3', rpm: 5715 }, { file: 'f1_v6_c.mp3', rpm: 7037 }],
        idle: 2600, maxRpm: 9000, launch: 3500, gears: [5, 6.8, 8.8, 11, 13.5], // sequential, road gearing: first runs to about 43 km/h
        upLow: 6000, upHigh: 8700, down: 4000, cut: 0.05, shiftTau: 0.06, level: 0.75, pops: [4, 9]
      }
    },
    {
      id: 'rec-f1', name: 'F1 V8', desc: 'Recorded 2012 Red Bull Renault',
      spec: {
        loops: [{ file: 'f1_v8_a.mp3', rpm: 7141 }, { file: 'f1_v8_b.mp3', rpm: 8048 }],
        // Road gearing: a real 2012 car runs first gear to about 100 km/h, which would make
        // normal driving one long note. These ratios shift every 15 to 20 km/h instead, over
        // the 5,000-11,700 rpm the two loops cover.
        idle: 5000, maxRpm: 11700, launch: 4000, gears: [3.5, 4.6, 5.8, 7, 8.3, 9.7, 11.2], // seven-speed seamless
        upLow: 9500, upHigh: 11400, down: 7000, cut: 0, shiftTau: 0.04, tauUp: 0.08, level: 0.7, toneOff: 4000, pops: [6, 14]
      }
    },
  ];

  // The "Real recordings" section goes first in the list.
  // A microphone: these are recordings, not synths.
  const MIC = '<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5v3.5M8.5 21h7"/>';
  const items = real.map(r => ({
    id: r.id, name: r.name, desc: r.desc, group: 'Real recordings', icon: MIC,
    create: (ctx, out) => build(ctx, out, r.spec)
  }));
  packs.unshift(...items);

  window.CabinTonesReal = { build, load, loadLoop, packs: real };
})();
