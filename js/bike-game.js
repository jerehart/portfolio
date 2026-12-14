/* Mini-game: a pixel-art bike that jumps over mounds, rolling tyres and holes,
   in front of the skylines of Metz, Paris, Florence and Rome.
   One action: jump (Z, Space, ↑ or W; tap or click). Esc pauses, M mutes.
   While a ride is on (running, paused or crashed) Space belongs to the game, so it
   never scrolls the page; before the first ride Space still scrolls (Z or a click starts).
   Music: a random Bach Invention or Sinfonia (chiptune render) for each ride.
   Colours come from the theme's --game-* CSS variables. */
(function () {
  const wrap = document.getElementById('bike-game');
  if (!wrap) return;
  const canvas = wrap.querySelector('canvas');
  const musicBtn = wrap.querySelector('.bike-game__music');
  const playBtn = wrap.querySelector('.bike-game__play');
  const ctx = canvas.getContext('2d');
  const root = document.documentElement;

  const S = 2;                 // CSS px per game pixel
  const H = 60;                // game height, in game pixels
  const GROUND = 52;           // y of the ground line
  const BIKE_X = 20;           // bike's fixed x on screen
  const BIKE_H = 21;           // sprite height (bottom of the wheels = GROUND - 1)
  const GRAVITY = 780, JUMP_V = -228, MAX_FALL = 400;

  let W = 300, dpr = 1;
  let colors = {};
  let state = 'idle';          // idle | run | pause | crash
  let visible = false;
  let last = 0, raf = 0;
  let g;                       // per-run state
  let best = +(localStorage.getItem('bikeBest') || 0);

  const fr = () => root.getAttribute('data-lang') === 'fr';
  const touch = () => matchMedia('(hover: none)').matches;
  const key = () => touch() ? (fr() ? 'Touchez' : 'Tap') : (fr() ? 'Espace ou Z' : 'Space or Z');
  const TXT = {
    idle: () => touch() ? (fr() ? 'Touchez pour rouler et sauter' : 'Tap to ride and jump')
                        : (fr() ? 'Z ou clic pour rouler · Espace ou Z pour sauter' : 'Z or click to ride · Space or Z to jump'),
    pause: () => fr() ? `Pause · ${key()} pour reprendre` : `Paused · ${key()} to resume`,
    crash: () => fr() ? `Chute ! ${key()} pour repartir` : `Crash! ${key()} to ride again`,
  };

  /* ---------- music ---------- */
  const TRACKS = [];
  for (const n of [2, 3, 4, 5, 7, 8, 10, 11, 13, 14, 15]) TRACKS.push(['invention', n]);
  for (let n = 1; n <= 15; n++) TRACKS.push(['sinfonia', n]);
  const audio = new Audio();
  audio.preload = 'none';
  audio.volume = .45;
  let musicOn = localStorage.getItem('bikeMusic') !== 'off';
  let track = -1;
  const trackName = () => track < 0 ? '' : `Bach · ${TRACKS[track][0] === 'invention' ? 'Invention' : 'Sinfonia'} ${TRACKS[track][1]}`;
  function newTrack() {
    let i;
    do { i = Math.floor(Math.random() * TRACKS.length); } while (i === track && TRACKS.length > 1);
    track = i;
    const [kind, n] = TRACKS[i];
    audio.src = `audio/${kind}${String(n).padStart(2, '0')}.mp3`;
  }
  function playMusic(fresh) {
    if (!musicOn) return;
    if (fresh || track < 0) newTrack();
    audio.play().catch(() => {});
  }
  function stopMusic() { audio.pause(); }
  // Crash sounds, synthesised (no files): one per obstacle type.
  //   hole: a wobbling slide down · mound: a thud, then a slide down · roller: two quick slides
  let actx = null;
  function tone(type, path, vol, len, at = 0) {
    const t0 = actx.currentTime + .03 + at, o = actx.createOscillator(), v = actx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(path[0][1], t0);
    for (const [t, f] of path.slice(1)) o.frequency.exponentialRampToValueAtTime(f, t0 + t);
    v.gain.setValueAtTime(0, t0);
    v.gain.linearRampToValueAtTime(vol, t0 + .008);
    v.gain.setValueAtTime(vol, t0 + len * .7);
    v.gain.linearRampToValueAtTime(0, t0 + len);
    o.connect(v).connect(actx.destination);
    o.start(t0);
    o.stop(t0 + len + .02);
    return o;
  }
  function thud(len, vol) {
    const n = Math.floor(actx.sampleRate * len), buf = actx.createBuffer(1, n, actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = actx.createBufferSource(), f = actx.createBiquadFilter(), v = actx.createGain(), t0 = actx.currentTime + .03;
    src.buffer = buf; f.type = 'bandpass'; f.frequency.value = 1800;
    v.gain.setValueAtTime(vol, t0); v.gain.exponentialRampToValueAtTime(.001, t0 + len);
    src.connect(f).connect(v).connect(actx.destination);
    src.start(t0);
  }
  function crashSound(kind) {
    if (!musicOn) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (kind === 'hole') {
        const o = tone('square', [[0, 660], [.75, 110]], .13, .78);
        const lfo = actx.createOscillator(), depth = actx.createGain();
        lfo.frequency.value = 14; depth.gain.value = 40;
        lfo.connect(depth).connect(o.frequency);
        lfo.start(); lfo.stop(actx.currentTime + .85);
      } else if (kind === 'roller') {
        tone('square', [[0, 990], [.22, 330]], .12, .24);
        tone('square', [[0, 660], [.38, 82]], .14, .42, .24);
      } else {
        thud(.12, .35);
        tone('triangle', [[0, 700], [.08, 980], [.7, 70]], .3, .72, .04);
      }
    } catch (e) {}
  }
  audio.addEventListener('ended', () => { if (state === 'run') playMusic(true); });
  function syncMusicBtn() {
    if (!musicBtn) return;
    musicBtn.setAttribute('aria-pressed', String(musicOn));
    musicBtn.title = musicOn ? (fr() ? 'Couper la musique (M)' : 'Mute music (M)')
                             : (fr() ? 'Activer la musique (M)' : 'Play music (M)');
    musicBtn.setAttribute('aria-label', musicBtn.title);
  }
  function toggleMusic() {
    musicOn = !musicOn;
    try { localStorage.setItem('bikeMusic', musicOn ? 'on' : 'off'); } catch (e) {}
    if (musicOn && state === 'run') playMusic(false); else stopMusic();
    syncMusicBtn();
    draw();
  }
  if (musicBtn) musicBtn.addEventListener('click', toggleMusic);

  function readColors() {
    const cs = getComputedStyle(root);
    const v = (n) => cs.getPropertyValue(n).trim();
    colors = { rider: v('--game-rider'), ink: v('--game-ink'), ground: v('--game-ground'),
               far: v('--game-far'), mound: v('--game-mound'), roller: v('--game-roller'),
               text: v('--text-muted') };
    paintSkyline();
  }

  function resize() {
    dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth;
    W = Math.max(100, Math.floor(cssW / S));
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(H * S * dpr);
    draw();
  }

  function reset() {
    g = { dist: 0, speed: 105, y: GROUND - BIKE_H, vy: 0, air: false, falling: false,
          obstacles: [], next: 140, t: 0, shake: 0, jumpHeld: false };
  }
  reset();

  /* ---------- skylines: painted once into an offscreen strip ---------- */
  const SH = 48;               // strip height; row SH-1 sits just above the ground line
  const GAP = 60;              // countryside between two cities
  const CITY_W = [150, 175, 165, 185];   // Metz, Paris, Florence, Rome
  const CYCLE = CITY_W.reduce((a, w) => a + w + GAP, 0);
  const sky = document.createElement('canvas');
  sky.width = CYCLE; sky.height = SH;

  function paintSkyline() {
    const m = document.createElement('canvas');
    m.width = CYCLE; m.height = SH;
    const c = m.getContext('2d');
    c.fillStyle = '#fff';
    let ox = 0;                                     // x offset of the current city
    // heights are measured up from the ground: h = 0 is the bottom row
    const col = (x, h0, h1) => { if (h1 > h0) c.fillRect(Math.round(ox + x), SH - Math.round(h1), 1, Math.round(h1) - Math.round(h0)); };
    const fill = (x0, x1, f) => { for (let x = x0; x < x1; x++) col(x, 0, f(x)); };
    const rect = (x0, x1, h0, h1) => { for (let x = x0; x < x1; x++) col(x, h0, h1); };
    const clear = (x, h) => c.clearRect(Math.round(ox + x), SH - 1 - Math.round(h), 1, 1);
    const dome = (cx, rx, base, ry, pow = 2) => {   // pow > 2 = rounder shoulders, < 2 = pointed
      for (let x = Math.ceil(cx - rx); x <= Math.floor(cx + rx); x++) {
        const t = Math.min(1, Math.abs(x + .5 - cx - .5) / rx);
        col(x, base, base + ry * Math.pow(1 - Math.pow(t, pow), 1 / 2));
      }
    };
    const houses = (x0, x1, lo, hi, seed) => {
      let x = x0;
      while (x < x1) {
        const w = 4 + ((seed = (seed * 9301 + 49297) % 233280) % 6);
        const h = lo + (seed % (hi - lo + 1));
        rect(x, Math.min(x + w, x1), 0, h);
        x += w;
      }
    };
    const hills = (w) => fill(0, w, (x) => 2 + 1.5 * Math.sin(x / 8) + Math.sin(x / 3.1));

    /* Metz: Centre Pompidou-Metz — tent roof swooping down to the ground in wide arches,
       spire with its open triangular frame, lift tower, the end of a gallery tube */
    houses(0, 22, 4, 7, 7);
    houses(130, CITY_W[0], 4, 7, 9);
    fill(22, 130, () => 1);                          // open esplanade around the museum
    {
      const cx = 76, half = 46;
      const top = (x) => {
        const t = Math.abs(x) / half;
        return 11 + 16 * Math.pow(1 - t, 2.4) + (x > 32 ? 4 * Math.sin(Math.PI * (x - 32) / 14) : 0);   // right edge lifts
      };
      rect(cx + 9, cx + 15, 0, 28);                   // lift tower behind the roof
      for (let x = -half; x <= half; x++) {
        const t = top(x);
        if (Math.abs(x) <= 16) col(cx + x, 0, t);     // glazed hall under the peak
        else col(cx + x, t - 3, t);                   // roof membrane over the open arches
      }
      for (const x of [-46, -45, -18, -17, 17, 18, 44, 45]) col(cx + x, 0, top(x));   // "tree" columns
      for (const x of [-47, -44, -19, -16, 16, 19, 43, 46]) col(cx + x, top(x) - 4, top(x) - 2);   // flared heads
      rect(cx - 27, cx - 16, 6, 11);                  // end of a gallery tube, left
      // spire: legs rising straight off the roof, open triangular frame, mast, small flag
      for (const x of [-3, 3]) col(cx + x, top(x) - 1, 29);
      for (let h = 29; h < 35; h++) {
        const hw = Math.round(3 * (35 - h) / 6);
        col(cx - hw, h, h + 1); col(cx + hw, h, h + 1);
        if (h === 31) for (let x = -hw; x <= hw; x++) col(cx + x, h, h + 1);
      }
      rect(cx, cx + 1, 35, 44);
      rect(cx + 1, cx + 5, 41, 44);                    // plain pennant at the top
    }
    ox += CITY_W[0]; hills(GAP); ox += GAP;

    /* Paris: Eiffel Tower (on the Champ-de-Mars trees), Sacré-Cœur on Montmartre */
    houses(0, 18, 7, 10, 3);
    houses(68, CITY_W[1], 7, 10, 5);
    fill(18, 68, (x) => 3 + (x % 5 < 3 ? 1 : 0));    // Champ-de-Mars trees: ground under the tower
    {
      const cx = 43, TOP = 45, F1 = 9, F2 = 22, F3 = 38;
      const hwAt = (h) => .6 + 14 * Math.pow(1 - h / TOP, 2.7);
      for (let h = 0; h < TOP; h++) {
        let hw = hwAt(h);
        if (h === F1 || h === F1 + 1) hw += 1.5;      // 1st floor
        if (h === F2) hw += 1;                        // 2nd floor
        if (h === F3) hw += .6;                       // top floor
        for (let x = Math.round(cx - hw); x <= Math.round(cx + hw); x++) col(x, h, h + 1);
      }
      // great arch between the legs, above the trees
      for (let h = 4; h < F1; h++) for (let x = -10; x <= 10; x++) {
        if ((x / 7.5) ** 2 + (h / (F1 + .5)) ** 2 < 1) clear(cx + x, h);
      }
      // lace: hollow legs with cross-bracing between the 1st and 2nd floors
      for (let h = F1 + 2; h < F2; h++) {
        const hw = Math.round(hwAt(h));
        for (let x = -hw + 1; x <= hw - 1; x++) if ((x + h) % 3 && (x - h) % 3) clear(cx + x, h);
      }
      for (let h = F2 + 1; h < F3; h += 3) clear(cx, h);   // airy upper mast
      rect(cx, cx + 1, TOP, 47);                      // antenna
      // Montmartre hill
      fill(85, 168, (x) => 9 * Math.sin(Math.PI * (x - 85) / 83));
      const b = 8, sc = 122;
      rect(sc - 14, sc + 15, b, b + 9);               // basilica body
      rect(sc - 4, sc + 5, b + 9, b + 14);            // tall drum
      dome(sc, 5, b + 14, 9, 1.7);                    // elongated main dome
      rect(sc, sc + 1, b + 23, b + 27);               // lantern
      rect(sc - 1, sc + 2, b + 24, b + 25);
      for (const x of [sc - 11, sc + 11]) { rect(x - 1, x + 2, b + 9, b + 11); dome(x, 2, b + 11, 4, 1.7); rect(x, x + 1, b + 15, b + 17); }
      for (const x of [sc - 6, sc + 6]) dome(x, 2, b + 9, 3, 1.7);
      rect(sc + 17, sc + 21, b, b + 20);              // campanile behind
      dome(sc + 18.5, 2, b + 20, 3, 1.7);
    }
    ox += CITY_W[1]; hills(GAP); ox += GAP;

    /* Florence: Brunelleschi's dome, Giotto's campanile, Palazzo Vecchio */
    houses(0, CITY_W[2], 5, 9, 11);
    {
      const cx = 46;
      rect(14, 70, 0, 12);                            // nave
      for (const x of [26, 66]) dome(x, 4, 12, 3);    // apse half-domes
      rect(cx - 8, cx + 9, 12, 19);                   // octagonal drum
      dome(cx + .5, 8.5, 19, 14, 1.35);               // pointed, tall dome
      rect(cx - 1, cx + 2, 33, 37);                   // lantern
      rect(cx, cx + 1, 37, 40);
      rect(76, 81, 0, 31);                            // Giotto's campanile
      for (const x of [76, 80]) rect(x, x + 1, 31, 32);
      // Palazzo Vecchio: block, crenellated gallery, tower set off-centre with its belfry
      rect(105, 128, 0, 17);
      rect(104, 129, 17, 19);
      for (let x = 104; x < 129; x += 2) rect(x, x + 1, 19, 20);
      rect(119, 123, 19, 31);
      rect(118, 124, 31, 34);
      for (let x = 118; x < 124; x += 2) rect(x, x + 1, 34, 35);
      rect(120, 122, 35, 38);
      rect(121, 122, 38, 41);
    }
    ox += CITY_W[2]; hills(GAP); ox += GAP;

    /* Rome: Colosseum (arcades, ruined outer ring), umbrella pines, St Peter's */
    houses(0, CITY_W[3], 3, 6, 5);
    {
      fill(12, 66, (x) => x < 44 ? 21 : 21 - Math.min(9, (x - 44) * .5));
      for (const [h0, h1] of [[2, 5], [8, 11], [14, 17]]) {
        for (let x = 13; x < 65; x++) {
          if (x % 4 === 0 || x % 4 === 3) continue;
          const top = x < 44 ? 21 : 21 - Math.min(9, (x - 44) * .5);
          for (let h = h0; h < Math.min(h1, top - 2); h++) clear(x, h);
        }
      }
      for (const px of [80, 172]) {                   // umbrella pines
        rect(px, px + 1, 0, 11);
        for (let x = -6; x <= 6; x++) col(px + x, 11 - (Math.abs(x) > 4 ? 0 : 1), 13 - Math.abs(x) * .3);
      }
      const sp = 132;
      rect(sp - 24, sp + 25, 0, 13);                  // façade
      for (let x = sp - 24; x <= sp + 24; x += 3) rect(x, x + 1, 13, 14);   // statues
      rect(sp - 8, sp + 9, 13, 18);                   // drum
      dome(sp + .5, 8.5, 18, 11, 2.2);                // dome
      rect(sp - 1, sp + 2, 29, 32);                   // lantern
      rect(sp, sp + 1, 32, 35);                       // cross
      rect(sp - 1, sp + 2, 33, 34);
      for (const x of [sp - 17, sp + 17]) { rect(x - 1, x + 2, 13, 15); dome(x, 2.5, 15, 3); }
    }
    ox += CITY_W[3]; hills(GAP);

    // tint the white mask with the theme colour
    const s = sky.getContext('2d');
    s.clearRect(0, 0, CYCLE, SH);
    s.globalCompositeOperation = 'source-over';
    s.drawImage(m, 0, 0);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = colors.far;
    s.fillRect(0, 0, CYCLE, SH);
    s.globalCompositeOperation = 'source-over';
  }

  /* ---------- drawing (in game pixels) ---------- */
  function px(x, y) { ctx.fillRect(Math.round(x), Math.round(y), 1, 1); }
  function line(x0, y0, x1, y1) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      ctx.fillRect(x0, y0, 1, 1);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  const ring = (r) => {
    const pts = [];
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      const d = Math.hypot(x, y);
      if (d > r - .55 && d < r + .45) pts.push([x, y]);
    }
    return pts;
  };
  const RING4 = ring(4), RING3 = ring(3);
  function wheel(cx, cy, r, pts, angle) {
    for (const [a, b] of pts) px(cx + a, cy + b);
    px(cx, cy);
    const ex = Math.cos(angle) * (r - 1), ey = Math.sin(angle) * (r - 1);
    line(cx - ex, cy - ey, cx + ex, cy + ey);   // one spoke through the hub, turning
  }

  function bike(x, y, dist) {               // 24 x 21 sprite, top-left at x,y
    x = Math.round(x); y = Math.round(y);
    const a = dist / 4;                     // wheel angle
    ctx.fillStyle = colors.ink;
    wheel(x + 5, y + 16, 4, RING4, a);
    wheel(x + 19, y + 16, 4, RING4, a);
    line(x + 5, y + 16, x + 11, y + 16);    // chain stay
    line(x + 5, y + 16, x + 8, y + 10);     // seat stay
    line(x + 8, y + 10, x + 11, y + 16);    // seat tube
    line(x + 8, y + 10, x + 17, y + 10);    // top tube
    line(x + 11, y + 16, x + 17, y + 10);   // down tube
    line(x + 17, y + 9, x + 19, y + 16);    // fork
    line(x + 17, y + 9, x + 17, y + 8);     // stem
    line(x + 16, y + 7, x + 19, y + 7);     // handlebar
    line(x + 7, y + 9, x + 9, y + 9);       // saddle
    // rider
    ctx.fillStyle = colors.rider;
    const pa = dist / 5;
    const pdx = x + 11 + Math.cos(pa) * 2.5, pdy = y + 16 + Math.sin(pa) * 2.5;
    const kx = (x + 8 + pdx) / 2 + 3, ky = (y + 8 + pdy) / 2 - 2;
    line(x + 8, y + 8, kx, ky);             // thigh
    line(kx, ky, pdx, pdy);                 // shin
    line(x + 8, y + 8, x + 13, y + 3);      // back
    line(x + 9, y + 8, x + 13, y + 4);      // back (thicker)
    line(x + 13, y + 4, x + 17, y + 7);     // arm
    ctx.fillRect(x + 13, y, 3, 3);          // head
  }

  function mound(o, sx) {
    ctx.fillStyle = colors.mound;
    for (let i = 0; i < o.w; i++) {
      const h = Math.max(1, Math.round(o.h * Math.sin(Math.PI * (i + .5) / o.w)));
      ctx.fillRect(Math.round(sx + i), GROUND - h, 1, h);
    }
  }

  function draw() {
    wrap.dataset.state = state;
    if (!colors.ink) readColors();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const shake = g.shake > 0 ? Math.round((Math.random() - .5) * 3) : 0;
    ctx.setTransform(S * dpr, 0, 0, S * dpr, shake * dpr, 0);
    ctx.imageSmoothingEnabled = false;

    // city skylines (parallax, wraps around)
    const off = Math.floor(g.dist * .25) % CYCLE;
    for (let x = -off; x < W; x += CYCLE) ctx.drawImage(sky, x, GROUND - 1 - SH);

    // ground, broken by holes, with a scrolling dotted texture
    const holes = g.obstacles.filter((o) => o.type === 'hole');
    const inHole = (wx) => holes.some((o) => wx >= o.x && wx < o.x + o.w);
    ctx.fillStyle = colors.ground;
    for (let x = 0; x < W; x++) {
      const wx = Math.floor(x + g.dist);
      if (inHole(wx)) continue;
      ctx.fillRect(x, GROUND, 1, 1);
      if ((wx * 7919) % 17 === 0) ctx.fillRect(x, GROUND + 3, 1, 1);
      if ((wx * 104729) % 37 === 0) ctx.fillRect(x, GROUND + 6, 1, 1);
    }

    for (const o of g.obstacles) {
      const sx = o.x - g.dist;
      if (sx > W || sx + o.w < 0) continue;
      if (o.type === 'mound') mound(o, sx);
      else if (o.type === 'roller') { ctx.fillStyle = colors.roller; wheel(Math.round(sx) + 3, GROUND - 4, 3, RING3, -o.spin); }
      else {                                   // hole: edges drop into the dark
        ctx.fillStyle = colors.ground;
        ctx.fillRect(Math.round(sx) - 1, GROUND + 1, 1, 3);
        ctx.fillRect(Math.round(sx + o.w), GROUND + 1, 1, 3);
      }
    }

    if (state !== 'crash' || Math.floor(g.t * 8) % 2 === 0) bike(BIKE_X, g.y, g.dist);

    // HUD (drawn in device pixels for crisp text)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = colors.text;
    ctx.font = '500 12px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    const score = String(Math.floor(g.dist / 12)).padStart(5, '0');
    ctx.fillText((best ? 'HI ' + String(best).padStart(5, '0') + '   ' : '') + score, W * S - 8, 6);
    if (musicOn && track >= 0 && state === 'run') { ctx.textAlign = 'left'; ctx.fillText('♪ ' + trackName(), 40, 6); }
    if (state !== 'run' && state !== 'idle') {
      ctx.textAlign = 'center';
      ctx.font = '500 13px "IBM Plex Mono", ui-monospace, monospace';
      ctx.fillStyle = state === 'crash' ? colors.rider : colors.text;
      ctx.fillText(TXT[state](), W * S / 2, 26);
    }
  }

  /* ---------- simulation ---------- */
  function spawn() {
    const r = Math.random();
    const x = g.dist + W + 10;
    let o;
    if (r < .38) o = { type: 'mound', x, w: 12 + Math.floor(Math.random() * 9), h: 4 + Math.floor(Math.random() * 5) };
    else if (r < .66) o = { type: 'roller', x, w: 7, vx: 27 + Math.random() * 33, spin: 0 };
    else o = { type: 'hole', x, w: 13 + Math.floor(Math.random() * Math.min(15, g.speed / 12)) };
    g.obstacles.push(o);
    g.next = x + o.w + 80 + g.speed * .55 + Math.random() * 135;
  }

  function overlaps(o) {
    if (o.type === 'hole') return false;
    const bx0 = g.dist + BIKE_X + 2, bx1 = g.dist + BIKE_X + 22, bottom = g.y + BIKE_H;
    const top = o.type === 'mound' ? GROUND - o.h + 1 : GROUND - 6;
    const ox0 = o.x + (o.type === 'mound' ? 3 : 1), ox1 = o.x + o.w - (o.type === 'mound' ? 3 : 1);
    return bx1 > ox0 && bx0 < ox1 && bottom > top;
  }

  function step(dt) {
    g.t += dt;
    if (g.shake > 0) g.shake -= dt;
    if (state !== 'run') return;
    const target = Math.min(225, 105 + g.t * 3);
    g.speed += (target - g.speed) * Math.min(1, dt * 3);
    g.dist += g.speed * dt;

    for (const o of g.obstacles) if (o.type === 'roller') { o.x -= o.vx * dt; o.spin += (g.speed + o.vx) * dt / 3; }
    g.obstacles = g.obstacles.filter((o) => o.x + o.w > g.dist - 30);
    if (g.dist + W + 10 >= g.next) spawn();

    // ground under the bike's middle?
    const mid = g.dist + BIKE_X + 12;
    const overHole = g.obstacles.some((o) => o.type === 'hole' && mid > o.x + 2 && mid < o.x + o.w - 2);
    const floor = GROUND - BIKE_H;
    if (!g.air && overHole) { g.air = true; g.falling = true; g.vy = 30; }

    if (g.air) {
      if (!g.jumpHeld && g.vy < -60) g.vy = -60;       // short hop when the key is released early
      g.vy = Math.min(MAX_FALL, g.vy + GRAVITY * dt);
      g.y += g.vy * dt;
      if (g.y >= floor && !g.falling) {
        if (overHole) g.falling = true;
        else { g.y = floor; g.vy = 0; g.air = false; }
      }
      if (g.falling && g.y > floor + 12) return crash('hole');
    }
    const hit = g.obstacles.find(overlaps);
    if (hit) crash(hit.type);
  }

  function crash(kind) {
    state = 'crash';
    g.shake = .25;
    stopMusic();                                  // music cuts, then the crash sound
    crashSound(kind);
    const score = Math.floor(g.dist / 12);
    if (score > best) { best = score; try { localStorage.setItem('bikeBest', best); } catch (e) {} }
  }

  function pause() {
    if (state !== 'run') return;
    state = 'pause';
    stopMusic();
    draw();
  }

  function loop(now) {
    const dt = Math.min(.05, (now - last) / 1000 || 0);
    last = now;
    step(dt);
    draw();
    raf = (state === 'run' || g.shake > 0) && visible ? requestAnimationFrame(loop) : 0;
  }
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } }

  /* ---------- input: one action, jump ---------- */
  function jump() {
    if (state === 'crash') { reset(); state = 'run'; playMusic(true); kick(); return; }
    if (state === 'idle') { state = 'run'; playMusic(true); kick(); }
    else if (state === 'pause') { state = 'run'; playMusic(false); kick(); }
    g.jumpHeld = true;
    if (!g.air) { g.air = true; g.falling = false; g.vy = JUMP_V; }
  }

  const isJump = (e) => e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW' || e.key === 'z' || e.key === 'Z';

  document.addEventListener('keydown', (e) => {
    if (!visible || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, textarea, select, button, a, [contenteditable]')) return;
    const live = state !== 'idle' || document.activeElement === canvas;
    if (isJump(e)) {
      // Before the first ride, Space and ↑ keep scrolling the page; Z / W start
      if (!live && (e.code === 'Space' || e.code === 'ArrowUp')) return;
      e.preventDefault();
      if (!e.repeat) jump();
    } else if (live && (e.key === 'm' || e.key === 'M')) toggleMusic();
    else if (e.key === 'Escape') pause();
  });
  document.addEventListener('keyup', (e) => { if (isJump(e)) g.jumpHeld = false; });
  playBtn.addEventListener('click', () => { canvas.focus({ preventScroll: true }); jump(); });
  canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); canvas.focus({ preventScroll: true }); jump(); });
  canvas.addEventListener('pointerup', () => { g.jumpHeld = false; });
  canvas.addEventListener('pointercancel', () => { g.jumpHeld = false; });

  /* ---------- visibility, theme, size ---------- */
  new IntersectionObserver(([en]) => {
    visible = en.isIntersecting;
    if (!visible) pause();
  }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  new MutationObserver(() => { readColors(); syncMusicBtn(); draw(); })
    .observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-lang'] });
  new ResizeObserver(resize).observe(canvas);
  if (document.fonts) document.fonts.ready.then(draw);
  readColors();
  syncMusicBtn();
  resize();
})();
