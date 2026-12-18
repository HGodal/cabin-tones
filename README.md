# CabinTones

Speed-reactive sounds for a car's built-in web browser. Open the page in the car, press **Start** and drive.
Most sounds are generated live with the Web Audio API. The **Real recordings** section at the top of the list plays real recorded engines instead.

## How it works
- **Speed:** the browser's location (GPS) API. Location never leaves the browser.
- **Acceleration and braking:** worked out from how fast the speed changes (`gps.js`). GPS gives about one fix a second,
  so acceleration is the trend of the last few fixes, and the speed is carried along it between fixes. A lift-off after a pull
  is caught on the first fix that shows it, not after the trend catches up, so pops and flutter come about a second sooner.
  `node test/gps-sim.js` replays simulated drives and checks how quickly lift-offs fire and that noisy GPS doesn't fake them.
- **Sound:** each pack in `sounds.js` turns speed and acceleration into synthesizer settings.

## Real recordings
Flat-plane V8, V10 supercar, Muscle V8, Dyno 16-valve four, Boxer four, Turbo-diesel pickup, Hillclimb V6 racer and F1 V8.

`real.js` plays short seamless loops of real engines, each held at one known RPM. A gearbox modelled on each car (real gear
ratios, shift points, and shift speed: snappy dual-clutch, manual with a clutch gap, or a slow automatic) turns speed into RPM,
every loop is pitch-shifted to follow it, and the two loops nearest the current RPM are crossfaded. Each loop's end is
blended into its start when it loads, so it never clicks as it wraps, and each loop is played by two voices that keep
jumping to random points in the recording with short crossfades, so it never repeats at a rhythm you can hear. Revs stay within about
1.45 times the highest recorded loop (1.8 for the V10, which only has two), so nothing sounds sped-up (the F1 V8 therefore tops out near 11,700 rpm). The dyno pack also
crossfades between full-load and zero-load recordings with the throttle. With Pops on, lifting off after a pull plays real
recorded backfires. The files (about 0.7 MB in total, mono MP3) live in `recordings/` and load only when you pick a pack.
Every file is CC0; sources and authors are listed in [`recordings/SOURCES.md`](recordings/SOURCES.md).

## Sound packs
Starship, Jet turbine, Retro 8-bit, Steam train, V8 muscle, Radial prop plane, Analog synth, Organ and rotary speaker, Wind rush, Farm tractor, Turbo tractor, V12 race car, Turbo four, Vintage car, Kazoo racer, Clown car, Rubber duck, Bass drop, Rotary, Flat-six, Superbike, Rally car, Monster truck, Light cycle, Fighter jet, and "Your own loop" (any audio file you pick).

The engine packs in `analog.js` fire individual cylinder pulses (with small random variations) into exhaust resonances, and the analog packs add tape wobble, saturation and a small room reverb for a more organic sound.

The packs in `engines.js` (tractors, V12, turbo four, vintage car) render a few seconds of individual combustion pulses into looping buffers, each pulse with its own small timing and strength wobble, and play them back faster or slower to follow the RPM from a small gearbox model. They need no AudioWorklet, so they also work when the page is opened from a local file.

`pops.js` gives every pack without its own exhaust pops a themed lift-off pop (lasers, bubbles, a DJ drop and so on), controlled by the Pops switch (off by default).

`flutter.js` adds turbo flutter, the "stu-tu-tu" a turbo car makes when you lift off after building boost, to every pack when the **Flutter** switch is on (off by default). Its timing comes from measuring real recordings: about 7 to 12 chirps after a normal pull (up to 18 after a long one), a steady 10 to 12 a second, each chirp pitched and falling about 40% through the run, with the last few fading out. The Kazoo racer gets its own by-mouth version: a breathy "pfff" and kazoo "tu-tu-tu"s that glide down from its voice pitch.

The silly packs live in `silly.js`. `banger.js` is Bass drop, an EDM track you play by driving: it builds from 50 km/h and drops when you pass 80 km/h.

`farts.js` is the **Fart packs** section at the bottom of the list: Classic fart, Wet fart, Squeaker and Tuba fart, plus Hold it in.
Each fart is rendered sample by sample from a small model of a flap buzzing open and shut, with every puff a little different,
sputters where the flap sticks shut, soft body resonances, and (for the wet ones) crackle and bubbles. The four regular packs follow
a pretend gearbox like the Kazoo racer and sputter at idle. With Pops on, lifting off fires a matching burst of short farts; with
Flutter on, a fart version of the stu-tu-tu with the same timing as `flutter.js`. **Hold it in** builds pressure while you
accelerate (tummy rumbles and a strained squeak that climbs) and lets out one massive fart when you lift off: the longer you
held it, the longer and bigger it is, up to about 6.5 seconds.

`crescendo.js` is Crescendo, music that grows with your speed: a lone flute when parked, then harp, strings, percussion, drums, horns and taiko join at set speeds, until an epic four-on-the-floor banger takes over from 75 km/h.

## Party mode
The **Party** switch at the top turns the whole dashboard into a light show that follows the drive (`party.js`, `party.css`).
It only runs while parked (Test mode, or below 5 km/h), pauses by itself as soon as you drive off, and leaves out the shaking, wobbling and flashing when the system asks for reduced motion.
Speed drives the colour cycling, disco beams, warp-speed stars, confetti wind, wobble and icon bounce, with fireworks at every 20 km/h and a hyperdrive glitch above 120 km/h.
Accelerating shoots flames, braking glows red and throws sparks, gear shifts fire shockwaves and a big "GEAR 3!", and lift-offs and loud moments in the sound (pops, bangs, drops) flash and shake the screen. Equalizer bars and the gauge's bass pulse follow the actual audio.
Flashes are kept under three a second, and if the browser can't hold about 40 fps it switches to a lighter show by itself.

While you drive, Party mode is sound only (`partysounds.js`): the screen stays calm and the button reads "Party (sound only)".
A club beat joins in from 5 km/h and builds in layers with your speed (kick, then hi-hats from 20, bassline from 35, claps from 50, chord stabs from 65), its tempo climbing from 110 to 128 BPM.
Passing 20, 40, 60 and 80 km/h sets off a "woo!" with a confetti-cannon pop, gear shifts fire a DJ zap, and braking muffles the beat until you let go.
Everything tops out at 80 km/h. With the music packs (Bass drop, Crescendo) the extra beat stays out, so only the whoops, zaps and braking muffle play. The same sounds also play while parked.

## Safety and levels
- All speed-based moments (the Bass drop, Crescendo's last layer) happen at 80 km/h or below, so nothing rewards driving faster.
- Pops are off until you turn them on, and no pack makes a sound that could be mistaken for a car horn.
- Every pack has a loudness trim (`TRIM_DB` in `app.js`, in dB, measured from a scripted test drive) so switching packs keeps about the same level, and the output runs through a limiter so loud moments never clip. The volume slider tops out a little below full scale.
- In GPS mode, acceleration is the trend over the last few location fixes, so steady acceleration is not mistaken for lifting off.

## Try it
Open `index.html` in any browser and choose **Test (parked)**. Hold the accelerate button to hear a pack rev up.

## Host it
Live at https://cabin-tones.vercel.app, deployed by Vercel. Every push to `main` goes to production,
and every other branch and pull request gets its own preview URL.

Any other static host works too, for example GitHub Pages (Settings > Pages > Deploy from branch `main`).
The page must be served over HTTPS for location to work.

## Add a sound pack
Add an object to the `packs` list in `sounds.js` with `create(ctx, out)` returning `update(s)` and `stop()`.
A pack can carry its own line icon as SVG markup in `icon`.
`s` holds `speed` (km/h), `load` (0 to 1, accelerating), `brake` (0 to 1) and `now` (audio clock time).
