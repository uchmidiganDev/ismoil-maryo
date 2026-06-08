/* =====================================================================
   SUPER PLUMBER ADVENTURE
   A complete 2D platformer in vanilla JavaScript.
   Sections:
     1. Configuration & constants
     2. Storage / progress / settings
     3. Audio engine (WebAudio synthesized SFX + music)
     4. Input (keyboard + touch)
     5. Level generation (procedural, 1000 unique levels)
     6. Entities (player, enemies, items, bosses)
     7. Physics & collision
     8. Rendering (parallax, day/night, sprites)
     9. Game loop & state machine
     10. UI menus / leaderboard / achievements
   ===================================================================== */

(() => {
'use strict';

// ---------- 1. CONFIG ----------
const CFG = {
  W: 960, H: 540,         // logical resolution
  GRAVITY: 0.7,
  JUMP_V: -13,
  MOVE_SPEED: 3.4,
  MAX_LEVEL: 1000,
  TILE: 40,
  GROUND_Y: 460,
};

// ---------- 2. STORAGE ----------
const SAVE_KEY = 'spa_save_v1';
const defaultSave = {
  unlocked: 1,
  completed: {},          // {levelNum: bestScore}
  totalCoins: 0,
  totalGems: 0,
  highScores: [],         // [{name, score, level}]
  achievements: {},
  settings: { music: true, sfx: true, vol: 0.5, forceTouch: false },
};
const save = Object.assign({}, defaultSave, JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'));
save.settings = Object.assign({}, defaultSave.settings, save.settings || {});
function persist() { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); }

// ---------- 3. AUDIO ----------
let actx;
function audio() { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); return actx; }
function beep(freq, dur=0.1, type='square', vol=0.2) {
  if (!save.settings.sfx) return;
  const ac = audio();
  const o = ac.createOscillator(); const g = ac.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.value = vol * save.settings.vol;
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination);
  o.start(); o.stop(ac.currentTime + dur);
}
const SFX = {
  jump: () => beep(520, 0.12, 'square', 0.18),
  coin: () => { beep(880,0.06,'square',0.15); setTimeout(()=>beep(1320,0.1,'square',0.15),60); },
  hit:  () => beep(120, 0.25, 'sawtooth', 0.25),
  power:() => { [440,660,880].forEach((f,i)=>setTimeout(()=>beep(f,0.1,'triangle',0.2),i*70)); },
  win:  () => { [523,659,784,1046].forEach((f,i)=>setTimeout(()=>beep(f,0.18,'square',0.22),i*120)); },
  lose: () => { [400,300,200,100].forEach((f,i)=>setTimeout(()=>beep(f,0.2,'sawtooth',0.22),i*120)); },
};
// Simple looping background music using oscillators
let musicTimer = null;
function startMusic() {
  stopMusic();
  if (!save.settings.music) return;
  const melody = [262,330,392,330,262,330,392,523,392,330,262];
  let i = 0;
  musicTimer = setInterval(() => {
    if (!save.settings.music) return;
    const ac = audio();
    const o = ac.createOscillator(); const g = ac.createGain();
    o.type = 'triangle'; o.frequency.value = melody[i % melody.length];
    g.gain.value = 0.06 * save.settings.vol;
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.4);
    o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime+0.4);
    i++;
  }, 380);
}
function stopMusic() { if (musicTimer) { clearInterval(musicTimer); musicTimer = null; } }

// ---------- 4. INPUT ----------
const keys = {};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.code === 'Escape' && state.mode === 'play') togglePause();
});
addEventListener('keyup', e => { keys[e.code] = false; });

// Touch controls
const isTouch = ('ontouchstart' in window) || save.settings.forceTouch;
document.querySelectorAll('#touch button').forEach(btn => {
  const k = btn.dataset.key;
  const down = e => { e.preventDefault(); keys[k] = true; };
  const up   = e => { e.preventDefault(); keys[k] = false; };
  btn.addEventListener('touchstart', down); btn.addEventListener('touchend', up);
  btn.addEventListener('mousedown', down); btn.addEventListener('mouseup', up); btn.addEventListener('mouseleave', up);
});

// ---------- 5. LEVEL GENERATION ----------
// Seeded PRNG so each level number is reproducible
function rng(seed) {
  let s = seed | 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) | 0; return ((s >>> 0) / 4294967296); };
}
function genLevel(num) {
  const rnd = rng(num * 7919 + 13);
  const isBoss = num % 50 === 0;
  const difficulty = Math.min(1, num / CFG.MAX_LEVEL);
  const length = isBoss ? 2400 : Math.floor(2400 + rnd() * 2000 + difficulty * 2000);
  const platforms = [];
  const enemies = [];
  const items = [];
  const hazards = [];

  // Ground segments with gaps
  let x = 0;
  while (x < length) {
    const segLen = 200 + Math.floor(rnd() * 320);
    platforms.push({ x, y: CFG.GROUND_Y, w: segLen, h: 80 });
    x += segLen;
    if (!isBoss && x < length - 300 && rnd() < 0.35 + difficulty * 0.3) {
      const gap = 60 + Math.floor(rnd() * (60 + difficulty * 80));
      // pit (no platform, lava if hard)
      if (rnd() < difficulty * 0.5) hazards.push({ x, y: CFG.GROUND_Y, w: gap, h: 80, type: 'lava' });
      x += gap;
    }
  }

  if (!isBoss) {
    // Floating platforms
    const floatCount = 6 + Math.floor(rnd() * 8 + difficulty * 6);
    for (let i = 0; i < floatCount; i++) {
      const px = 300 + Math.floor(rnd() * (length - 600));
      const py = 200 + Math.floor(rnd() * 220);
      const pw = 80 + Math.floor(rnd() * 120);
      platforms.push({ x: px, y: py, w: pw, h: 20, floating: true });
      // Coin trail on top
      for (let c = 0; c < Math.floor(pw / 30); c++) {
        items.push({ x: px + 10 + c*30, y: py - 28, type: 'coin' });
      }
    }
    // Enemies
    const enemyCount = 3 + Math.floor(rnd() * 5 + difficulty * 10);
    for (let i = 0; i < enemyCount; i++) {
      const ex = 400 + Math.floor(rnd() * (length - 600));
      const flying = rnd() < 0.3 + difficulty * 0.2;
      enemies.push({
        x: ex, y: flying ? 200 + rnd()*150 : CFG.GROUND_Y - 32,
        w: 32, h: 32, vx: (rnd() < 0.5 ? -1 : 1) * (1 + difficulty * 1.5),
        vy: 0, type: flying ? 'fly' : 'walk',
        baseY: flying ? 200 + rnd()*150 : 0, phase: rnd()*Math.PI*2, hp: 1,
      });
    }
    // Coins scattered
    for (let i = 0; i < 20 + difficulty*30; i++) {
      items.push({ x: 200 + rnd() * (length-400), y: CFG.GROUND_Y - 30 - rnd()*200, type: 'coin' });
    }
    // Gems
    for (let i = 0; i < 2 + Math.floor(rnd()*3); i++) {
      items.push({ x: 300 + rnd()*(length-600), y: 100 + rnd()*250, type: 'gem' });
    }
    // Power-ups
    const pwrs = ['speed','djump','shield','invinc'];
    for (let i = 0; i < 1 + Math.floor(rnd()*2); i++) {
      items.push({ x: 400 + rnd()*(length-800), y: 150 + rnd()*200, type: 'power', power: pwrs[Math.floor(rnd()*pwrs.length)] });
    }
    // Extra life rarely
    if (rnd() < 0.25) items.push({ x: 500+rnd()*(length-1000), y: 100+rnd()*200, type: '1up' });
  } else {
    // Boss arena
    enemies.push({
      x: length - 400, y: CFG.GROUND_Y - 80, w: 80, h: 80,
      vx: -1.5 - difficulty*1.5, vy: 0, type: 'boss', baseY: CFG.GROUND_Y - 80,
      phase: 0, hp: 5 + Math.floor(num / 50),
    });
    // Give player items
    items.push({ x: 200, y: CFG.GROUND_Y-30, type: 'power', power: 'shield' });
    items.push({ x: 280, y: CFG.GROUND_Y-30, type: 'power', power: 'invinc' });
  }

  // Goal flag at end
  const goalX = length - 80;
  return { num, length, platforms, enemies, items, hazards, goalX, isBoss, difficulty };
}

// ---------- 6/7. ENTITIES + PHYSICS ----------
const player = {
  x: 60, y: 400, w: 30, h: 40,
  vx: 0, vy: 0, onGround: false,
  facing: 1, animT: 0,
  lives: 3, jumpsLeft: 1,
  power: null, powerT: 0,   // active power-up
  invincT: 0,               // invincibility frames after hit
  coins: 0, gems: 0, score: 0,
};
function resetPlayer() {
  player.x = 60; player.y = 400; player.vx = 0; player.vy = 0;
  player.onGround = false; player.jumpsLeft = 1;
  player.power = null; player.powerT = 0; player.invincT = 0;
}
function aabb(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// ---------- 8. RENDER ----------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
function fitCanvas() {
  // keep logical resolution; CSS scales it
  canvas.width = CFG.W; canvas.height = CFG.H;
}
fitCanvas();
addEventListener('resize', fitCanvas);

// Camera
const cam = { x: 0 };

// Day/night cycle: 0..1 (0 = day, 1 = night)
function timeOfDay() {
  return (Math.sin(performance.now() / 30000) + 1) / 2; // slow oscillation
}
function lerpColor(c1, c2, t) {
  return c1.map((v,i) => Math.round(v + (c2[i] - v) * t));
}
function rgb(c) { return `rgb(${c[0]},${c[1]},${c[2]})`; }

function drawBackground() {
  const t = timeOfDay();
  const top = lerpColor([108,193,255], [10,15,50], t);
  const bot = lerpColor([200,230,255], [40,30,80], t);
  const g = ctx.createLinearGradient(0,0,0,CFG.H);
  g.addColorStop(0, rgb(top)); g.addColorStop(1, rgb(bot));
  ctx.fillStyle = g; ctx.fillRect(0,0,CFG.W,CFG.H);

  // Sun / moon
  ctx.fillStyle = t < 0.5 ? '#fff59d' : '#e0e0e0';
  ctx.beginPath();
  ctx.arc(CFG.W*0.8, 80 + t*40, 30, 0, Math.PI*2); ctx.fill();

  // Stars (night)
  if (t > 0.5) {
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 40; i++) {
      const sx = (i * 137) % CFG.W;
      const sy = (i * 53) % 250;
      ctx.fillRect(sx, sy, 2, 2);
    }
  }
  // Parallax mountains (3 layers)
  const layers = [
    { speed: 0.2, color: lerpColor([90,140,90],[30,40,60],t), h: 220 },
    { speed: 0.4, color: lerpColor([60,110,70],[20,30,50],t), h: 160 },
    { speed: 0.7, color: lerpColor([40,90,50],[15,25,40],t), h: 110 },
  ];
  layers.forEach(L => {
    ctx.fillStyle = rgb(L.color);
    ctx.beginPath();
    const off = -(cam.x * L.speed) % 300;
    ctx.moveTo(off - 300, CFG.H);
    for (let x = -300; x <= CFG.W + 300; x += 100) {
      const y = CFG.H - L.h + Math.sin((x + cam.x * L.speed) * 0.01) * 30;
      ctx.lineTo(off + x, y);
    }
    ctx.lineTo(off + CFG.W + 300, CFG.H); ctx.closePath(); ctx.fill();
  });
}

function drawPlatform(p) {
  const x = p.x - cam.x;
  if (x + p.w < 0 || x > CFG.W) return;
  if (p.floating) {
    ctx.fillStyle = '#8d6e63'; ctx.fillRect(x, p.y, p.w, p.h);
    ctx.fillStyle = '#4caf50'; ctx.fillRect(x, p.y, p.w, 6);
  } else {
    ctx.fillStyle = '#6d4c41'; ctx.fillRect(x, p.y, p.w, p.h);
    ctx.fillStyle = '#43a047'; ctx.fillRect(x, p.y, p.w, 10);
    // grass tufts
    ctx.fillStyle = '#2e7d32';
    for (let gx = 0; gx < p.w; gx += 20) ctx.fillRect(x+gx, p.y-2, 4, 4);
  }
}
function drawHazard(h) {
  const x = h.x - cam.x;
  if (x + h.w < 0 || x > CFG.W) return;
  ctx.fillStyle = '#ff5722';
  ctx.fillRect(x, h.y + 60, h.w, h.h - 60);
  ctx.fillStyle = '#ffeb3b';
  for (let i = 0; i < h.w; i += 16) {
    ctx.beginPath();
    ctx.moveTo(x+i, h.y+60);
    ctx.lineTo(x+i+8, h.y+50 + Math.sin(performance.now()/200 + i)*4);
    ctx.lineTo(x+i+16, h.y+60);
    ctx.fill();
  }
}
function drawItem(it) {
  const x = it.x - cam.x;
  if (x < -20 || x > CFG.W) return;
  const y = it.y + Math.sin(performance.now()/300 + it.x) * 3;
  if (it.type === 'coin') {
    ctx.fillStyle = '#ffd54a';
    ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI*2); ctx.fill();
    ctx.strokeStyle = '#b8860b'; ctx.lineWidth=2; ctx.stroke();
  } else if (it.type === 'gem') {
    ctx.fillStyle = '#26c6da';
    ctx.beginPath();
    ctx.moveTo(x, y-10); ctx.lineTo(x+8, y); ctx.lineTo(x, y+10); ctx.lineTo(x-8, y); ctx.closePath();
    ctx.fill(); ctx.strokeStyle='#006064'; ctx.stroke();
  } else if (it.type === '1up') {
    ctx.fillStyle = '#e53935';
    ctx.fillRect(x-10, y-10, 20, 20);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px sans-serif';
    ctx.fillText('1UP', x-9, y+3);
  } else if (it.type === 'power') {
    const colors = { speed:'#ff9800', djump:'#03a9f4', shield:'#9c27b0', invinc:'#ffd54a' };
    ctx.fillStyle = colors[it.power] || '#fff';
    ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle='#fff'; ctx.font='bold 12px sans-serif';
    ctx.fillText('★', x-4, y+4);
  }
}
function drawEnemy(e) {
  const x = e.x - cam.x;
  if (x + e.w < 0 || x > CFG.W) return;
  if (e.type === 'walk') {
    ctx.fillStyle = '#795548';
    ctx.fillRect(x, e.y, e.w, e.h);
    ctx.fillStyle = '#fff'; ctx.fillRect(x+6, e.y+8, 6, 6); ctx.fillRect(x+20, e.y+8, 6, 6);
    ctx.fillStyle = '#000'; ctx.fillRect(x+8, e.y+10, 3, 3); ctx.fillRect(x+22, e.y+10, 3, 3);
  } else if (e.type === 'fly') {
    ctx.fillStyle = '#c62828';
    ctx.beginPath(); ctx.arc(x+16, e.y+16, 16, 0, Math.PI*2); ctx.fill();
    // wings
    ctx.fillStyle = 'rgba(255,255,255,.6)';
    const wf = Math.sin(performance.now()/80)*6;
    ctx.beginPath(); ctx.ellipse(x, e.y+10+wf, 12, 6, 0, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x+32, e.y+10+wf, 12, 6, 0, 0, Math.PI*2); ctx.fill();
  } else if (e.type === 'boss') {
    ctx.fillStyle = '#6a1b9a';
    ctx.fillRect(x, e.y, e.w, e.h);
    ctx.fillStyle = '#ffd54a'; ctx.font = 'bold 14px sans-serif';
    ctx.fillText('BOSS HP:'+e.hp, x, e.y-8);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x+15, e.y+20, 12, 12); ctx.fillRect(x+53, e.y+20, 12, 12);
    ctx.fillStyle = '#000';
    ctx.fillRect(x+18, e.y+24, 6, 6); ctx.fillRect(x+56, e.y+24, 6, 6);
  }
}
function drawPlayer() {
  const x = player.x - cam.x;
  const y = player.y;
  // Flash when invincible
  if (player.invincT > 0 && Math.floor(performance.now()/80)%2) return;
  // Shield aura
  if (player.power === 'shield') {
    ctx.strokeStyle = 'rgba(156,39,176,.7)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x+player.w/2, y+player.h/2, 28, 0, Math.PI*2); ctx.stroke();
  }
  if (player.power === 'invinc') {
    ctx.fillStyle = `hsl(${(performance.now()/4)%360},80%,60%)`;
  } else {
    ctx.fillStyle = '#1565c0';
  }
  ctx.fillRect(x, y+15, player.w, player.h-15); // body
  ctx.fillStyle = '#ffcc80'; ctx.fillRect(x+4, y, 22, 18); // head
  ctx.fillStyle = '#e53935'; ctx.fillRect(x+2, y-4, 26, 8); // cap
  ctx.fillStyle = '#000';
  const eyeX = player.facing > 0 ? x+18 : x+8;
  ctx.fillRect(eyeX, y+6, 4, 4);
  // legs animation
  const t = Math.sin(player.animT) * 4;
  ctx.fillStyle = '#3e2723';
  ctx.fillRect(x+4, y+player.h-6, 8, 6+Math.max(0,t));
  ctx.fillRect(x+18, y+player.h-6, 8, 6+Math.max(0,-t));
}
function drawGoal(goalX) {
  const x = goalX - cam.x;
  ctx.fillStyle = '#fff'; ctx.fillRect(x, CFG.GROUND_Y-160, 4, 160);
  ctx.fillStyle = '#e53935';
  ctx.beginPath(); ctx.moveTo(x+4, CFG.GROUND_Y-160); ctx.lineTo(x+50, CFG.GROUND_Y-145); ctx.lineTo(x+4, CFG.GROUND_Y-130); ctx.fill();
}

// ---------- 9. GAME LOOP / STATE ----------
const state = {
  mode: 'menu',           // menu | play | pause | gameover | victory
  level: null,
  startLevel: 1,
  fps: 60, frameT: 0, lastT: 0,
};

function startLevel(n) {
  state.level = genLevel(n);
  resetPlayer();
  player.lives = Math.max(player.lives, 3);
  cam.x = 0;
  state.mode = 'play';
  document.getElementById('hud').classList.remove('hidden');
  hideAllMenus();
  if (isTouch || save.settings.forceTouch) document.getElementById('touch').classList.remove('hidden');
  startMusic();
  updateHUD();
}

function update(dt) {
  if (state.mode !== 'play') return;
  const lvl = state.level;
  const speedMult = player.power === 'speed' ? 1.6 : 1;

  // Input
  let moved = false;
  if (keys['ArrowLeft'] || keys['KeyA']) { player.vx = -CFG.MOVE_SPEED * speedMult; player.facing = -1; moved = true; }
  else if (keys['ArrowRight'] || keys['KeyD']) { player.vx = CFG.MOVE_SPEED * speedMult; player.facing = 1; moved = true; }
  else player.vx *= 0.7;

  // Jump
  const jumpPressed = keys['Space'] || keys['ArrowUp'] || keys['KeyW'];
  if (jumpPressed && !player._jumpHeld) {
    const maxJumps = player.power === 'djump' ? 2 : 1;
    if (player.onGround) { player.vy = CFG.JUMP_V; player.onGround = false; player.jumpsLeft = maxJumps - 1; SFX.jump(); }
    else if (player.jumpsLeft > 0) { player.vy = CFG.JUMP_V; player.jumpsLeft--; SFX.jump(); }
    player._jumpHeld = true;
  }
  if (!jumpPressed) player._jumpHeld = false;

  // Physics
  player.vy += CFG.GRAVITY;
  if (player.vy > 18) player.vy = 18;
  player.x += player.vx;
  player.y += player.vy;
  if (moved) player.animT += 0.3; else player.animT = 0;

  // Bound left
  if (player.x < 0) player.x = 0;

  // Platform collisions
  player.onGround = false;
  for (const p of lvl.platforms) {
    if (aabb(player, p)) {
      // Resolve from top
      const prevY = player.y - player.vy;
      if (prevY + player.h <= p.y + 1) {
        player.y = p.y - player.h; player.vy = 0; player.onGround = true;
        const maxJumps = player.power === 'djump' ? 2 : 1;
        player.jumpsLeft = maxJumps - 1;
      } else if (player.vy < 0 && prevY >= p.y + p.h - 1) {
        player.y = p.y + p.h; player.vy = 0;
      } else {
        // side
        if (player.x + player.w/2 < p.x + p.w/2) player.x = p.x - player.w;
        else player.x = p.x + p.w;
      }
    }
  }
  // Hazards
  for (const h of lvl.hazards) {
    if (aabb(player, h)) damagePlayer(true);
  }
  // Fall off world
  if (player.y > CFG.H + 100) damagePlayer(true);

  // Timers
  if (player.powerT > 0) { player.powerT -= dt; if (player.powerT <= 0) player.power = null; }
  if (player.invincT > 0) player.invincT -= dt;

  // Enemies update
  for (const e of lvl.enemies) {
    if (e.dead) continue;
    if (e.type === 'walk') {
      e.x += e.vx;
      // turn around at platform edges or walls
      let onPlat = false;
      for (const p of lvl.platforms) {
        if (e.x + e.w > p.x && e.x < p.x + p.w && Math.abs((e.y + e.h) - p.y) < 4) {
          onPlat = true;
          // check edge
          const aheadX = e.vx > 0 ? e.x + e.w + 4 : e.x - 4;
          if (aheadX < p.x || aheadX > p.x + p.w) e.vx = -e.vx;
        }
      }
      if (!onPlat) { e.y += 4; }
    } else if (e.type === 'fly') {
      e.phase += 0.04;
      e.x += e.vx;
      e.y = e.baseY + Math.sin(e.phase) * 40;
      if (e.x < 100 || e.x > lvl.length - 100) e.vx = -e.vx;
    } else if (e.type === 'boss') {
      e.phase += 0.02;
      e.x += e.vx;
      if (e.x < lvl.length - 700 || e.x > lvl.length - 100) e.vx = -e.vx;
      e.y = e.baseY + Math.sin(e.phase) * 20;
    }
    // Collision with player
    if (aabb(player, e)) {
      const stomped = player.vy > 0 && (player.y + player.h - e.y) < 20;
      if (stomped && e.type !== 'boss') {
        e.dead = true; player.vy = CFG.JUMP_V * 0.6;
        player.score += 100; SFX.hit();
      } else if (stomped && e.type === 'boss') {
        e.hp--; player.vy = CFG.JUMP_V * 0.7; SFX.hit();
        if (e.hp <= 0) { e.dead = true; player.score += 1000; }
      } else if (player.invincT <= 0 && player.power !== 'invinc') {
        damagePlayer(false);
      } else if (player.power === 'invinc') {
        e.dead = true; player.score += 100;
      }
    }
  }

  // Items
  for (const it of lvl.items) {
    if (it.taken) continue;
    const box = { x: it.x-12, y: it.y-12, w: 24, h: 24 };
    if (aabb(player, box)) {
      it.taken = true;
      if (it.type === 'coin') { player.coins++; player.score += 10; save.totalCoins++; SFX.coin(); }
      else if (it.type === 'gem') { player.gems++; player.score += 50; save.totalGems++; SFX.coin(); }
      else if (it.type === '1up') { player.lives++; SFX.power(); }
      else if (it.type === 'power') {
        player.power = it.power; player.powerT = 8; SFX.power();
        unlockAch('powerup', 'Power Up!');
      }
      updateHUD();
    }
  }

  // Camera follow
  cam.x = Math.max(0, Math.min(player.x - CFG.W/2, lvl.length - CFG.W));

  // Goal
  if (player.x > lvl.goalX) winLevel();
}

function damagePlayer(fatal) {
  if (player.invincT > 0) return;
  if (player.power === 'shield') { player.power = null; player.invincT = 1.5; SFX.hit(); return; }
  player.lives--;
  SFX.hit();
  if (player.lives <= 0 || fatal) {
    if (fatal && player.lives > 0 && player.lives !== 0) {
      // respawn
      resetPlayer(); cam.x = 0;
      updateHUD();
      return;
    }
    gameOver();
  } else {
    player.invincT = 1.5;
    if (fatal) { resetPlayer(); cam.x = 0; }
    updateHUD();
  }
}

function winLevel() {
  SFX.win();
  const lvlNum = state.level.num;
  const prev = save.completed[lvlNum] || 0;
  if (player.score > prev) save.completed[lvlNum] = player.score;
  if (lvlNum + 1 <= CFG.MAX_LEVEL && (save.unlocked < lvlNum + 1)) save.unlocked = lvlNum + 1;
  // Leaderboard
  save.highScores.push({ name: 'You', score: player.score, level: lvlNum, date: Date.now() });
  save.highScores.sort((a,b) => b.score - a.score);
  save.highScores = save.highScores.slice(0, 10);
  // Achievements
  if (lvlNum >= 10) unlockAch('lvl10', 'Reached Level 10');
  if (lvlNum >= 50) unlockAch('boss1', 'First Boss Down');
  if (lvlNum >= 100) unlockAch('lvl100', 'Centurion');
  if (player.coins >= 50) unlockAch('coins50', 'Coin Hoarder');
  persist();
  state.mode = 'victory';
  document.getElementById('vc-score').textContent = player.score;
  document.getElementById('menu-victory').classList.remove('hidden');
  document.getElementById('hud').classList.add('hidden');
  stopMusic();
}

function gameOver() {
  SFX.lose();
  state.mode = 'gameover';
  document.getElementById('go-score').textContent = player.score;
  document.getElementById('menu-gameover').classList.remove('hidden');
  document.getElementById('hud').classList.add('hidden');
  stopMusic();
  // Save score
  save.highScores.push({ name: 'You', score: player.score, level: state.level.num, date: Date.now() });
  save.highScores.sort((a,b) => b.score - a.score);
  save.highScores = save.highScores.slice(0, 10);
  persist();
}

function render() {
  drawBackground();
  if (state.mode === 'play' || state.mode === 'pause') {
    const lvl = state.level;
    for (const h of lvl.hazards) drawHazard(h);
    for (const p of lvl.platforms) drawPlatform(p);
    for (const it of lvl.items) if (!it.taken) drawItem(it);
    for (const e of lvl.enemies) if (!e.dead) drawEnemy(e);
    drawGoal(lvl.goalX);
    drawPlayer();
  }
}

function loop(ts) {
  const dt = Math.min(0.05, (ts - state.lastT) / 1000 || 0.016);
  state.lastT = ts;
  state.frameT += dt;
  update(dt);
  render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(ts => { state.lastT = ts; requestAnimationFrame(loop); });

// ---------- 10. UI ----------
function hideAllMenus() {
  ['menu-main','menu-levels','menu-settings','menu-pause','menu-gameover','menu-victory','menu-leaderboard','menu-achievements']
    .forEach(id => document.getElementById(id).classList.add('hidden'));
}
function showMenu(id) { hideAllMenus(); document.getElementById(id).classList.remove('hidden'); }

function updateHUD() {
  document.getElementById('hud-lives').textContent = player.lives;
  document.getElementById('hud-coins').textContent = player.coins;
  document.getElementById('hud-gems').textContent = player.gems;
  document.getElementById('hud-score').textContent = player.score;
  document.getElementById('hud-level').textContent = state.level ? state.level.num : 1;
  document.getElementById('hud-power').textContent = player.power ? '⚡'+player.power : '';
}

function togglePause() {
  if (state.mode === 'play') { state.mode = 'pause'; showMenu('menu-pause'); stopMusic(); }
  else if (state.mode === 'pause') { state.mode = 'play'; hideAllMenus(); document.getElementById('hud').classList.remove('hidden'); startMusic(); }
}

function buildLevelGrid() {
  const grid = document.getElementById('level-grid');
  grid.innerHTML = '';
  for (let i = 1; i <= CFG.MAX_LEVEL; i++) {
    const b = document.createElement('button');
    b.textContent = i;
    if (i % 50 === 0) b.classList.add('boss');
    if (i > save.unlocked) { b.classList.add('locked'); b.disabled = true; }
    if (save.completed[i]) b.classList.add('completed');
    b.addEventListener('click', () => { player.coins=0; player.gems=0; player.score=0; player.lives=3; startLevel(i); });
    grid.appendChild(b);
  }
}
function buildLeaderboard() {
  const ol = document.getElementById('leaderboard-list');
  ol.innerHTML = '';
  if (!save.highScores.length) { ol.innerHTML = '<li>No scores yet</li>'; return; }
  save.highScores.forEach((s,i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>#${i+1} L${s.level}</span><span>${s.score}</span>`;
    ol.appendChild(li);
  });
}
function buildAchievements() {
  const ul = document.getElementById('achievements-list');
  ul.innerHTML = '';
  const all = [
    ['lvl10','Reach Level 10'],
    ['boss1','Defeat first boss'],
    ['lvl100','Reach Level 100'],
    ['coins50','Collect 50 coins in one run'],
    ['powerup','Use a power-up'],
  ];
  all.forEach(([k,l]) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${l}</span><span>${save.achievements[k] ? '✅' : '🔒'}</span>`;
    ul.appendChild(li);
  });
}
function unlockAch(key, label) {
  if (save.achievements[key]) return;
  save.achievements[key] = Date.now(); persist();
  const t = document.createElement('div'); t.id = 'toast'; t.textContent = '🏆 ' + label;
  document.getElementById('game-root').appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

// Menu button handlers
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action]');
  if (!a) return;
  const act = a.dataset.action;
  if (act === 'play') { player.coins=0; player.gems=0; player.score=0; player.lives=3; startLevel(save.unlocked); }
  else if (act === 'levels') { buildLevelGrid(); showMenu('menu-levels'); }
  else if (act === 'settings') { showMenu('menu-settings'); }
  else if (act === 'leaderboard') { buildLeaderboard(); showMenu('menu-leaderboard'); }
  else if (act === 'achievements') { buildAchievements(); showMenu('menu-achievements'); }
  else if (act === 'back') { showMenu('menu-main'); }
  else if (act === 'resume') { togglePause(); }
  else if (act === 'quit') {
    state.mode = 'menu'; stopMusic();
    document.getElementById('hud').classList.add('hidden');
    document.getElementById('touch').classList.add('hidden');
    showMenu('menu-main');
  }
  else if (act === 'retry') { player.coins=0; player.gems=0; player.score=0; player.lives=3; startLevel(state.level.num); }
  else if (act === 'next') {
    const nxt = Math.min(CFG.MAX_LEVEL, state.level.num + 1);
    startLevel(nxt);
  }
  else if (act === 'reset-progress') {
    if (confirm('Reset all progress?')) {
      localStorage.removeItem(SAVE_KEY);
      location.reload();
    }
  }
});
document.getElementById('btn-pause').addEventListener('click', togglePause);

// Settings binding
const setMusic = document.getElementById('set-music');
const setSfx   = document.getElementById('set-sfx');
const setVol   = document.getElementById('set-vol');
const setTouch = document.getElementById('set-touch');
setMusic.checked = save.settings.music;
setSfx.checked   = save.settings.sfx;
setVol.value     = save.settings.vol;
setTouch.checked = save.settings.forceTouch;
setMusic.onchange = () => { save.settings.music = setMusic.checked; persist(); if (state.mode==='play') startMusic(); else stopMusic(); };
setSfx.onchange   = () => { save.settings.sfx   = setSfx.checked; persist(); };
setVol.oninput    = () => { save.settings.vol   = parseFloat(setVol.value); persist(); };
setTouch.onchange = () => { save.settings.forceTouch = setTouch.checked; persist(); document.getElementById('touch').classList.toggle('hidden', !setTouch.checked && !isTouch); };

// Show main menu initially
showMenu('menu-main');

// FPS-friendly: pause when tab hidden
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.mode === 'play') togglePause();
});

})();
