# CabinTones

Speed-reactive sounds for a car's built-in web browser. Open the page in the car, press **Start** and drive.
All sounds are generated live with the Web Audio API, so there are no audio files to find or mix.

## How it works
- **Speed:** the browser's location (GPS) API. Location never leaves the browser.
- **Acceleration and braking:** worked out from how fast the speed changes.
- **Sound:** each pack in `sounds.js` turns speed and acceleration into synthesizer settings.

## Sound packs
Starship, Jet turbine, Retro 8-bit, Steam train, V8 muscle, Radial prop plane, Analog synth, Organ and rotary speaker, Wind rush, Farm tractor, Turbo tractor, V12 race car, Turbo four, Vintage car, Kazoo racer, Clown car, Rubber duck, Bass drop, Rotary, Flat-six, Superbike, Rally car, Monster truck, Light cycle, Fighter jet, and "Your own loop" (any audio file you pick).

The engine packs in `analog.js` fire individual cylinder pulses (with small random variations) into exhaust resonances, and the analog packs add tape wobble, saturation and a small room reverb for a more organic sound.

The packs in `engines.js` (tractors, V12, turbo four, vintage car) render a few seconds of individual combustion pulses into looping buffers, each pulse with its own small timing and strength wobble, and play them back faster or slower to follow the RPM from a small gearbox model. They need no AudioWorklet, so they also work when the page is opened from a local file.

`pops.js` gives every pack without its own exhaust pops a themed lift-off pop (lasers, bubbles, an air horn and so on), controlled by the Pops switch.

The silly packs live in `silly.js`. `banger.js` is Bass drop, an EDM track you play by driving: it builds from 70 km/h and drops when you pass 100 km/h.

`crescendo.js` is Crescendo, music that grows with your speed: a lone flute when parked, then harp, strings, percussion, drums, horns and taiko join at set speeds, until an epic four-on-the-floor banger takes over from 85 km/h.

## Party mode
The **Party** switch at the top turns the whole dashboard into a light show that follows the drive (`party.js`, `party.css`).
Speed drives the colour cycling, disco beams, warp-speed stars, confetti wind, wobble and icon bounce, with fireworks at every 20 km/h and a hyperdrive glitch above 120 km/h.
Accelerating shoots flames, braking glows red and throws sparks, gear shifts fire shockwaves and a big "GEAR 3!", and lift-offs and loud moments in the sound (pops, bangs, drops) flash and shake the screen. Equalizer bars and the gauge's bass pulse follow the actual audio.
Flashes are kept under three a second, and if the browser can't hold about 40 fps it switches to a lighter show by itself.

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
