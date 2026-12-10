/* =====================================================================
   HERO ARENA (Grok version) - game.js
   Layout (ready for online multiplayer later):
     1. SIMULATION  - pure game state + step(state, inputs, dt). No DOM, no canvas.
                      Every fighter (human or AI) is an entity in state.fighters,
                      driven by an input object {mx, my, aim, attack, special, dash}.
     2. INPUT       - turns keyboard / mouse / touch into that input object.
     3. RENDER      - draws a state; reads sim events for effects.
     4. UI / LOOP   - screens, HUD, best score, main loop.
   Character data lives in characters.js (HERO_CONFIG).
   ===================================================================== */
(() => {
'use strict';
const CFG = window.HERO_CONFIG;
const GAME = { roundSeconds: 150, worldW: 1400, worldH: 1000, bestKey: 'heroArenaGrok.best.v1' };
const PILLARS = [{x:420,y:330,r:46},{x:980,y:330,r:46},{x:420,y:670,r:46},{x:980,y:670,r:46}];
const rand = (a,b) => a + Math.random()*(b-a);
const clamp = (v,a,b) => v<a?a:v>b?b:v;
const d2 = (a,b) => (a.x-b.x)**2 + (a.y-b.y)**2;
const EMPTY_INPUT = { mx:0, my:0, aim:null, attack:false, special:false, dash:false };

/* ============================ 1. SIMULATION ============================ */
// AI rival heroes (previews of the roster). Same shape as a hero config.
const RIVALS = [
  { name:'Frost',  r:17, colors:{body:'#3fb8ff',accent:'#e6f7ff',glow:'#008cff',projectile:'#9be7ff'}, stats:{speed:5,power:3,health:6,special:5},
    attack:{cooldown:0.5,projectileSpeed:430,range:520,size:7}, special:{cooldown:7,radius:150,damageMult:2,burnDps:0,burnTime:0}, dash:{cooldown:2.6,distance:170,burnDps:0} },
  { name:'Shadow', r:16, colors:{body:'#7a4dff',accent:'#d6c8ff',glow:'#5a1dff',projectile:'#c3a6ff'}, stats:{speed:6,power:4,health:5,special:5},
    attack:{cooldown:0.55,projectileSpeed:470,range:500,size:6}, special:{cooldown:7,radius:140,damageMult:2,burnDps:0,burnTime:0}, dash:{cooldown:2.0,distance:200,burnDps:0} },
  { name:'Zippy',  r:15, colors:{body:'#ffd400',accent:'#fffbe0',glow:'#ffae00',projectile:'#fff27a'}, stats:{speed:8,power:3,health:4,special:4},
    attack:{cooldown:0.45,projectileSpeed:520,range:480,size:5}, special:{cooldown:8,radius:130,damageMult:2,burnDps:0,burnTime:0}, dash:{cooldown:1.6,distance:210,burnDps:0} },
  { name:'Titan',  r:23, colors:{body:'#8e99a8',accent:'#eef1f5',glow:'#5d6b7d',projectile:'#d6dde6'}, stats:{speed:3,power:6,health:10,special:5},
    attack:{cooldown:0.75,projectileSpeed:380,range:460,size:10}, special:{cooldown:6,radius:170,damageMult:2,burnDps:0,burnTime:0}, dash:{cooldown:3.2,distance:150,burnDps:0} }
];
const MOBS = {
  grunt:   { hp:28,  speed:95,  r:14, dmg:10, color:'#5fd38a', points:10, ai:'chase'  },
  runner:  { hp:16,  speed:175, r:11, dmg:7,  color:'#4fc8ff', points:12, ai:'flank'  },
  shooter: { hp:24,  speed:85,  r:13, dmg:9,  color:'#c77dff', points:15, ai:'kite'   },
  brute:   { hp:120, speed:60,  r:24, dmg:24, color:'#a3a9b3', points:35, ai:'charge' }
};

// Stat 1-10 -> real numbers. `level` (1-10) is the free upgrade hook for later.
function heroStats(hero, level) {
  const L = CFG.leveling.perLevel, k = n => 1 + (level-1)*n, s = hero.stats;
  return {
    speed: (130 + s.speed*14) * k(L.speed),
    damage: (6 + s.power*2.2) * k(L.power),
    maxHp: Math.round((60 + s.health*12) * k(L.health)),
    specialCd: hero.special.cooldown * (1.3 - s.special*0.05) / k(L.special),
    specialPower: (0.6 + s.special*0.08) * k(L.special)
  };
}

function makeFighter(id, hero, team, controller, x, y, level, hpMult) {
  const st = heroStats(hero, level || 1), hp = st.maxHp * (hpMult || 1);
  return { id, kind:'fighter', hero, team, controller, x, y, vx:0, vy:0, kx:0, ky:0, r: hero.r || 18, st, hp, max: hp,
    face:-Math.PI/2, moveAng:-Math.PI/2, atkCd:0, spCd:0, dashCd:0, dashT:0, dvx:0, dvy:0, inv:0, flash:0,
    burn:0, burnDps:0, trailT:0, alive:true, score:0, kills:0, combo:0, comboT:0, bestCombo:0, points:150,
    ai: controller === 'ai' ? { strafe:1, flipT:2, burstT:0, burstCd:1 } : null };
}

// playerDefs: [{id, heroKey, controller:'local'|'remote'}] - a list, so more players can join later.
function createState(playerDefs) {
  const S = { t:0, timeLeft:GAME.roundSeconds, wave:0, waveT:0, over:false, result:null, rivalIdx:0,
    fighters:[], mobs:[], shots:[], fires:[], pickups:[], spawns:[], events:[], nextId:1 };
  playerDefs.forEach((p, i) => S.fighters.push(makeFighter(p.id, CFG.heroes[p.heroKey], 'hero', p.controller,
    700 + (i - (playerDefs.length-1)/2)*60, 800, CFG.leveling.currentLevel)));
  nextWave(S);
  return S;
}
const heroesOf = S => S.fighters.filter(f => f.team === 'hero' && f.alive);
const enemiesOf = S => S.mobs.concat(S.fighters.filter(f => f.team !== 'hero' && f.alive));
const hostilesOf = (S, team) => team === 'hero' ? enemiesOf(S) : heroesOf(S);
const emit = (S, type, data) => S.events.push(Object.assign({ type }, data));
function nearest(list, e) { let best = null, bd = Infinity; for (const t of list) { const q = d2(t, e); if (q < bd) { bd = q; best = t; } } return best; }

function nextWave(S) {
  S.wave++; S.waveT = 0;
  const n = S.wave, count = 3 + Math.floor(n*1.8);
  for (let i = 0; i < count; i++) {
    const r = Math.random(); let t = 'grunt';
    if (n >= 4 && r < 0.12) t = 'brute'; else if (n >= 3 && r < 0.34) t = 'shooter'; else if (n >= 2 && r < 0.58) t = 'runner';
    queueSpawn(S, t, i*0.3);
  }
  if (n % 3 === 0) for (let i = 0; i < Math.min(n/3, 3); i++) queueSpawn(S, 'rival', 0.5 + i*1.2);
  emit(S, 'banner', { text: n % 3 === 0 ? `Wave ${n} · Rival hero!` : `Wave ${n}` });
}
function queueSpawn(S, type, delay) {
  const W = GAME.worldW, H = GAME.worldH, hs = heroesOf(S); let x, y, tries = 0;
  do {
    const side = Math.floor(Math.random()*4);
    if (side < 2) { x = side ? W-60 : 60; y = rand(60, H-60); } else { y = side === 2 ? 60 : H-60; x = rand(60, W-60); }
  } while (tries++ < 12 && hs.some(h => d2(h, {x,y}) < 380*380));
  S.spawns.push({ type, x, y, t: delay + 0.9 });
}
function spawnNow(S, sp) {
  const w = S.wave - 1;
  if (sp.type === 'rival') {
    const def = RIVALS[S.rivalIdx++ % RIVALS.length];
    S.fighters.push(makeFighter('r' + (S.nextId++), def, 'rival', 'ai', sp.x, sp.y, 1, 1 + 0.15*w));
    return;
  }
  const m = MOBS[sp.type], sc = 1 + 0.13*w;
  S.mobs.push({ id:S.nextId++, kind:'mob', type:sp.type, x:sp.x, y:sp.y, vx:0, vy:0, kx:0, ky:0, r:m.r, hp:m.hp*sc, max:m.hp*sc,
    speed:m.speed*(1 + 0.025*w), dmg:m.dmg*(1 + 0.07*w), color:m.color, points:m.points, ai:m.ai,
    fireCd:rand(1,2.2), hitCd:0, burn:0, burnDps:0, flash:0, st:'move', stT:rand(0,1), side:Math.random()<.5?1:-1, cvx:0, cvy:0 });
}

function applyDamage(S, t, amt, src, dot) {
  if (t.kind === 'fighter' && !dot) { if (t.inv > 0) return false; t.inv = t.team === 'hero' ? 0.45 : 0.06; }
  t.hp -= amt;
  if (src) t.lastHitBy = src.id;
  if (!dot) {
    t.flash = 0.1;
    emit(S, 'hit', { x:t.x, y:t.y, amt, onHero: t.team === 'hero', color: t.kind === 'mob' ? t.color : t.hero.colors.glow });
    if (t.team === 'hero') t.combo = 0;
  }
  return true;
}

function collideWorld(e) {
  e.x = clamp(e.x, e.r, GAME.worldW - e.r); e.y = clamp(e.y, e.r, GAME.worldH - e.r);
  for (const p of PILLARS) {
    const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1, min = p.r + e.r;
    if (d < min) { e.x = p.x + dx/d*min; e.y = p.y + dy/d*min; }
  }
}

function updateFighter(S, f, inp, dt) {
  const st = f.st, h = f.hero;
  f.atkCd -= dt; f.spCd -= dt; f.dashCd -= dt; f.inv -= dt; f.flash -= dt;
  const mv = Math.hypot(inp.mx || 0, inp.my || 0);
  if (f.dashT > 0) {
    f.dashT -= dt; f.x += f.dvx*dt; f.y += f.dvy*dt; f.trailT -= dt;
    if (f.trailT <= 0 && h.dash.burnDps > 0) {
      f.trailT = 0.03;
      S.fires.push({ x:f.x, y:f.y, r:24, t:1.4, max:1.4, dps:h.dash.burnDps, team:f.team, owner:f.id, color:h.colors.glow });
    }
  } else {
    let mx = inp.mx || 0, my = inp.my || 0;
    if (mv > 1) { mx /= mv; my /= mv; }
    if (mv > 0.1) f.moveAng = Math.atan2(my, mx);
    const k = Math.min(1, dt*14);
    f.vx += (mx*st.speed - f.vx)*k; f.vy += (my*st.speed - f.vy)*k;
    f.x += (f.vx + f.kx)*dt; f.y += (f.vy + f.ky)*dt;
  }
  f.kx *= Math.max(0, 1 - dt*8); f.ky *= Math.max(0, 1 - dt*8);
  collideWorld(f);
  f.face = inp.aim != null ? inp.aim : f.moveAng;

  if (inp.attack && f.atkCd <= 0) {
    f.atkCd = h.attack.cooldown;
    const a = f.face + rand(-0.03, 0.03), sp = h.attack.projectileSpeed;
    S.shots.push({ x:f.x + Math.cos(a)*f.r, y:f.y + Math.sin(a)*f.r, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp, r:h.attack.size,
      dmg:st.damage, life:h.attack.range/sp, team:f.team, owner:f.id, color:h.colors.projectile });
  }
  if (inp.special && f.spCd <= 0) {
    f.spCd = st.specialCd;
    const R = h.special.radius, dmg = st.damage*h.special.damageMult*st.specialPower;
    for (const t of hostilesOf(S, f.team)) {
      const dx = t.x - f.x, dy = t.y - f.y, dd = Math.hypot(dx, dy) || 1;
      if (dd < R + t.r) {
        applyDamage(S, t, dmg, f);
        t.kx += dx/dd*520; t.ky += dy/dd*520;
        if (h.special.burnDps) { t.burn = h.special.burnTime; t.burnDps = h.special.burnDps; t.lastHitBy = f.id; }
      }
    }
    S.shots = S.shots.filter(s => s.team === f.team || Math.hypot(s.x - f.x, s.y - f.y) > R); // burns away enemy bullets
    emit(S, 'ring', { x:f.x, y:f.y, r:R, color:h.colors.glow, big: f.team === 'hero' });
  }
  if (inp.dash && f.dashCd <= 0 && f.dashT <= 0) {
    f.dashCd = h.dash.cooldown;
    const a = mv > 0.1 ? Math.atan2(inp.my, inp.mx) : f.face, spd = 950;
    f.dashT = h.dash.distance/spd; f.dvx = Math.cos(a)*spd; f.dvy = Math.sin(a)*spd;
    f.inv = Math.max(f.inv, f.dashT + 0.1);
    emit(S, 'dash', { x:f.x, y:f.y, color:h.colors.glow });
  }
}

// AI rivals produce the SAME input object a human would.
function aiInput(S, f, dt) {
  const ai = f.ai, inp = { mx:0, my:0, aim:null, attack:false, special:false, dash:false };
  const tgt = nearest(heroesOf(S), f); if (!tgt) return inp;
  const dx = tgt.x - f.x, dy = tgt.y - f.y, d = Math.hypot(dx, dy) || 1, ux = dx/d, uy = dy/d;
  ai.flipT -= dt; if (ai.flipT <= 0) { ai.strafe *= -1; ai.flipT = rand(1.2, 2.8); }
  const want = d > 300 ? 1 : d < 190 ? -1 : 0;
  inp.mx = ux*want - uy*ai.strafe*0.8; inp.my = uy*want + ux*ai.strafe*0.8;
  if (f.x < 130) inp.mx += 1; if (f.x > GAME.worldW - 130) inp.mx -= 1;
  if (f.y < 130) inp.my += 1; if (f.y > GAME.worldH - 130) inp.my -= 1;
  const tt = d / f.hero.attack.projectileSpeed;
  inp.aim = Math.atan2(tgt.y + tgt.vy*tt*0.8 - f.y, tgt.x + tgt.vx*tt*0.8 - f.x) + rand(-0.08, 0.08);
  ai.burstCd -= dt; ai.burstT -= dt;
  if (ai.burstCd <= 0) { ai.burstT = rand(0.6, 1.2); ai.burstCd = ai.burstT + rand(0.6, 1.3); }
  inp.attack = ai.burstT > 0 && d < f.hero.attack.range;
  if (f.dashCd <= 0) for (const s of S.shots) {      // dodge incoming fireballs
    if (s.team !== 'hero') continue;
    const rx = f.x - s.x, ry = f.y - s.y, dist = Math.hypot(rx, ry), sv = Math.hypot(s.vx, s.vy);
    if (dist < 150 && (rx*s.vx + ry*s.vy)/(dist*sv) > 0.92 && Math.random() < 0.05 + 0.01*S.wave) {
      const side = Math.random() < .5 ? 1 : -1; inp.mx = -s.vy/sv*side; inp.my = s.vx/sv*side; inp.dash = true; break;
    }
  }
  if (d < f.hero.special.radius*0.85 && f.spCd <= 0) inp.special = true;
  return inp;
}

function updateMob(S, m, dt) {
  m.flash -= dt; m.hitCd -= dt; m.stT -= dt; m.fireCd -= dt;
  const tgt = nearest(heroesOf(S), m); if (!tgt) return;
  const dx = tgt.x - m.x, dy = tgt.y - m.y, d = Math.hypot(dx, dy) || 1, ux = dx/d, uy = dy/d;
  let vx = 0, vy = 0;
  if (m.ai === 'chase') { vx = ux; vy = uy; }
  else if (m.ai === 'flank') { if (d > 160) { vx = ux*0.7 - uy*m.side*0.7; vy = uy*0.7 + ux*m.side*0.7; } else { vx = ux; vy = uy; } }
  else if (m.ai === 'kite') {
    const want = d < 240 ? -1 : d > 330 ? 1 : 0;
    vx = ux*want - uy*m.side*0.6; vy = uy*want + ux*m.side*0.6;
    if (m.stT <= 0) { m.side *= -1; m.stT = rand(1.5, 3); }
    if (m.fireCd <= 0 && d < 560) {
      m.fireCd = rand(1.6, 2.4) / (1 + 0.04*S.wave);
      const sp = 300, tt = d/sp, a = Math.atan2(tgt.y + tgt.vy*tt*0.6 - m.y, tgt.x + tgt.vx*tt*0.6 - m.x);
      S.shots.push({ x:m.x, y:m.y, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp, r:6, dmg:m.dmg, life:2.2, team:'mob', owner:m.id, color:'#e0a8ff' });
    }
  } else if (m.ai === 'charge') {
    if (m.st === 'move') { vx = ux; vy = uy; if (d < 290 && m.stT <= 0) { m.st = 'wind'; m.stT = 0.6; m.cvx = ux; m.cvy = uy; } }
    else if (m.st === 'wind') { m.cvx = ux; m.cvy = uy; if (m.stT <= 0) { m.st = 'charge'; m.stT = 0.55; } }
    else if (m.st === 'charge') { m.x += m.cvx*450*dt; m.y += m.cvy*450*dt; if (m.stT <= 0) { m.st = 'rest'; m.stT = 0.9; } }
    else if (m.stT <= 0) { m.st = 'move'; m.stT = 1.2; } else { vx = ux*0.3; vy = uy*0.3; }
  }
  m.vx = vx*m.speed; m.vy = vy*m.speed;
  m.x += (m.vx + m.kx)*dt; m.y += (m.vy + m.ky)*dt;
  m.kx *= Math.max(0, 1 - dt*7); m.ky *= Math.max(0, 1 - dt*7);
  collideWorld(m);
  if (d < m.r + tgt.r && m.hitCd <= 0) { m.hitCd = 0.7; applyDamage(S, tgt, m.st === 'charge' ? m.dmg*1.5 : m.dmg, null); }
}

function separate(S) {
  const list = enemiesOf(S);
  for (let i = 0; i < list.length; i++) for (let j = i+1; j < list.length; j++) {
    const a = list[i], b = list[j], dx = b.x - a.x, dy = b.y - a.y, min = a.r + b.r, q = dx*dx + dy*dy;
    if (q < min*min && q > 0.01) { const d = Math.sqrt(q), push = (min - d)/2, nx = dx/d, ny = dy/d; a.x -= nx*push; a.y -= ny*push; b.x += nx*push; b.y += ny*push; }
  }
}

function onKill(S, e) {
  emit(S, 'death', { x:e.x, y:e.y, color: e.kind === 'mob' ? e.color : e.hero.colors.glow, big: e.kind === 'fighter' });
  const k = S.fighters.find(f => f.id === e.lastHitBy && f.team === 'hero' && f.alive) || heroesOf(S)[0];
  if (!k) return;
  k.combo++; k.comboT = 2.5; k.kills++; k.bestCombo = Math.max(k.bestCombo, k.combo);
  const pts = Math.round(e.points * (1 + Math.min(k.combo - 1, 20)*0.1));
  k.score += pts;
  emit(S, 'text', { x:e.x, y:e.y - 10, text:'+' + pts, color:'#ffd23f', size: e.kind === 'fighter' ? 26 : 16 });
  if (Math.random() < (e.kind === 'fighter' ? 1 : 0.09)) S.pickups.push({ x:e.x, y:e.y, t:10, heal: e.kind === 'fighter' ? 40 : 22 });
}

function endGame(S, survived) {
  S.over = true;
  for (const h of heroesOf(S)) if (survived) h.score += Math.round(h.hp*3) + S.wave*40;
  S.result = { survived };
}

// The one function a server could run later: advance the world by dt using everyone's inputs.
function step(S, inputs, dt) {
  if (S.over) return;
  S.t += dt; S.timeLeft -= dt; S.waveT += dt;
  for (let i = S.spawns.length - 1; i >= 0; i--) { const sp = S.spawns[i]; sp.t -= dt; if (sp.t <= 0) { spawnNow(S, sp); S.spawns.splice(i, 1); } }
  for (const f of S.fighters) if (f.alive) updateFighter(S, f, f.controller === 'ai' ? aiInput(S, f, dt) : (inputs[f.id] || EMPTY_INPUT), dt);
  for (const m of S.mobs) updateMob(S, m, dt);
  separate(S);
  // shots
  const heroT = heroesOf(S), enemyT = enemiesOf(S);
  for (let i = S.shots.length - 1; i >= 0; i--) {
    const s = S.shots[i]; s.x += s.vx*dt; s.y += s.vy*dt; s.life -= dt;
    let dead = s.life <= 0 || s.x < 0 || s.y < 0 || s.x > GAME.worldW || s.y > GAME.worldH;
    if (!dead) for (const p of PILLARS) if ((s.x-p.x)**2 + (s.y-p.y)**2 < (p.r+s.r)**2) { dead = true; emit(S, 'spark', { x:s.x, y:s.y, color:s.color }); break; }
    if (!dead) for (const t of (s.team === 'hero' ? enemyT : heroT)) {
      if (t.hp > 0 && (t.x-s.x)**2 + (t.y-s.y)**2 < (t.r+s.r)**2) {
        const src = S.fighters.find(f => f.id === s.owner);
        if (applyDamage(S, t, s.dmg, src)) { const kb = t.kind === 'fighter' ? 0.12 : 0.3; t.kx += s.vx*kb; t.ky += s.vy*kb; }
        dead = true; break;
      }
    }
    if (dead) S.shots.splice(i, 1);
  }
  // fire trails
  for (let i = S.fires.length - 1; i >= 0; i--) {
    const f = S.fires[i]; f.t -= dt;
    if (f.t <= 0) { S.fires.splice(i, 1); continue; }
    for (const t of (f.team === 'hero' ? enemyT : heroT)) if (d2(t, f) < (t.r + f.r)**2) { t.burn = Math.max(t.burn, 1.2); t.burnDps = Math.max(t.burnDps, f.dps); t.lastHitBy = f.owner; }
  }
  // pickups
  for (let i = S.pickups.length - 1; i >= 0; i--) {
    const p = S.pickups[i]; p.t -= dt;
    const h = heroT.find(h => d2(h, p) < (h.r + 16)**2);
    if (h) { const gain = Math.min(p.heal, h.max - h.hp); h.hp += gain; emit(S, 'text', { x:p.x, y:p.y, text:'+' + Math.round(gain) + ' HP', color:'#7dffb0', size:16 }); }
    if (h || p.t <= 0) S.pickups.splice(i, 1);
  }
  // burning
  for (const e of S.mobs.concat(S.fighters)) if (e.burn > 0 && e.hp > 0) { e.burn -= dt; applyDamage(S, e, e.burnDps*dt, null, true); }
  // deaths
  for (let i = S.mobs.length - 1; i >= 0; i--) if (S.mobs[i].hp <= 0) { onKill(S, S.mobs[i]); S.mobs.splice(i, 1); }
  for (const f of S.fighters) if (f.alive && f.hp <= 0) {
    f.alive = false; f.hp = 0;
    if (f.team !== 'hero') onKill(S, f); else emit(S, 'heroDown', { x:f.x, y:f.y, color:f.hero.colors.glow });
  }
  S.fighters = S.fighters.filter(f => f.alive || f.team === 'hero');
  for (const h of heroesOf(S)) if (h.comboT > 0) { h.comboT -= dt; if (h.comboT <= 0) h.combo = 0; }
  // waves
  const rivals = S.fighters.some(f => f.team === 'rival');
  const cleared = !S.mobs.length && !rivals;
  if (!S.spawns.length && (cleared || (S.waveT > 24 && S.mobs.length <= 3 && !rivals))) {
    if (cleared) for (const h of heroesOf(S)) { h.score += 25*S.wave; emit(S, 'text', { x:h.x, y:h.y - 40, text:'Wave clear +' + 25*S.wave, color:'#7dffb0', size:20 }); }
    nextWave(S);
  }
  if (!heroesOf(S).length) endGame(S, false);
  else if (S.timeLeft <= 0) { S.timeLeft = 0; endGame(S, true); }
}

/* ============================== 2. INPUT ============================== */
const $ = id => document.getElementById(id);
const cv = $('game'), ctx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1, zoom = 1;
const cam = { x:0, y:0 };
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1); W = innerWidth; H = innerHeight;
  cv.width = W*DPR; cv.height = H*DPR; zoom = clamp(Math.min(W, H)/640, 0.6, 1.1);
}
addEventListener('resize', resize); resize();

const keys = {}, queued = { special:false, dash:false }, mouse = { x:0, y:0, down:false, lastT:-1e9 };
const joy = { id:null, ox:0, oy:0, x:0, y:0 };
let touchAttack = false;
const stickEl = $('stick'), knobEl = $('knob');
function setTouch() { document.body.classList.add('touch'); mouse.lastT = -1e9; }

addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (['arrowup','arrowdown','arrowleft','arrowright',' '].includes(k)) e.preventDefault();
  if (!keys[k]) {
    if (k === 'k' || k === 'e') queued.special = true;
    if (k === 'l' || k === 'shift') queued.dash = true;
    if (k === 'p' || k === 'escape') togglePause();
    if (k === 'enter' && (state === 'title' || state === 'over')) startGame();
  }
  keys[k] = true;
});
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.down = false; touchAttack = false; });
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') {
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.lastT = performance.now();
    if (e.button === 0) mouse.down = true; if (e.button === 2) queued.special = true;
    return;
  }
  setTouch();
  if (joy.id === null && e.clientX < W*0.6) {
    joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.x = joy.y = 0;
    stickEl.style.display = 'block'; stickEl.style.left = joy.ox + 'px'; stickEl.style.top = joy.oy + 'px'; knobEl.style.transform = '';
  }
});
addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') { mouse.x = e.clientX; mouse.y = e.clientY; mouse.lastT = performance.now(); return; }
  if (e.pointerId === joy.id) {
    let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy; const d = Math.hypot(dx, dy), max = 50;
    if (d > max) { dx = dx/d*max; dy = dy/d*max; }
    joy.x = dx/max; joy.y = dy/max; knobEl.style.transform = `translate(${dx}px,${dy}px)`;
  }
});
const endPointer = e => {
  if (e.pointerType === 'mouse' && e.button === 0) mouse.down = false;
  if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; stickEl.style.display = 'none'; }
};
addEventListener('pointerup', endPointer); addEventListener('pointercancel', endPointer);
document.querySelectorAll('.ab').forEach(b => {
  const act = b.dataset.act;
  b.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    if (e.pointerType !== 'mouse') setTouch();
    if (act === 'attack') { touchAttack = true; try { b.setPointerCapture(e.pointerId); } catch (_) {} } else queued[act] = true;
  });
  const up = () => { if (act === 'attack') touchAttack = false; };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
});

// Local device -> input object for one fighter. (A remote player would send this same object.)
function readLocalInput(S, f) {
  let mx = 0, my = 0;
  if (keys.a || keys.arrowleft) mx--; if (keys.d || keys.arrowright) mx++;
  if (keys.w || keys.arrowup) my--; if (keys.s || keys.arrowdown) my++;
  mx += joy.x; my += joy.y;
  let aim = null;
  if (performance.now() - mouse.lastT < 2500 || mouse.down) {
    aim = Math.atan2(mouse.y/zoom + cam.y - f.y, mouse.x/zoom + cam.x - f.x);
  } else {
    const t = nearest(enemiesOf(S), f);
    if (t && d2(t, f) < (f.hero.attack.range + 120)**2) aim = Math.atan2(t.y - f.y, t.x - f.x);
  }
  const inp = { mx, my, aim, attack: !!(keys.j || keys[' '] || mouse.down || touchAttack), special: queued.special, dash: queued.dash };
  queued.special = queued.dash = false;
  return inp;
}

/* ============================== 3. RENDER ============================== */
const fx = { parts:[], texts:[], rings:[], shake:0, hurt:0 };
const floor = document.createElement('canvas');
(function buildFloor() {
  floor.width = GAME.worldW; floor.height = GAME.worldH; const c = floor.getContext('2d');
  const g = c.createRadialGradient(700, 500, 50, 700, 500, 800); g.addColorStop(0, '#22183a'); g.addColorStop(1, '#0f1226');
  c.fillStyle = g; c.fillRect(0, 0, GAME.worldW, GAME.worldH);
  c.strokeStyle = 'rgba(255,255,255,0.045)'; c.lineWidth = 1;
  for (let x = 0; x <= GAME.worldW; x += 50) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, GAME.worldH); c.stroke(); }
  for (let y = 0; y <= GAME.worldH; y += 50) { c.beginPath(); c.moveTo(0, y); c.lineTo(GAME.worldW, y); c.stroke(); }
  c.strokeStyle = 'rgba(255,120,40,0.18)'; c.lineWidth = 6;
  c.beginPath(); c.arc(700, 500, 170, 0, 7); c.stroke(); c.beginPath(); c.arc(700, 500, 60, 0, 7); c.stroke();
  c.beginPath(); c.moveTo(700, 0); c.lineTo(700, 330); c.moveTo(700, 670); c.lineTo(700, 1000); c.stroke();
  c.strokeStyle = '#ff6a1a'; c.lineWidth = 8; c.shadowColor = '#ff3d00'; c.shadowBlur = 25; c.strokeRect(4, 4, GAME.worldW - 8, GAME.worldH - 8);
})();

function burst(x, y, color, n, speed, size) {
  for (let i = 0; i < n && fx.parts.length < 500; i++) {
    const a = Math.random()*6.283, s = rand(0.3, 1)*speed;
    fx.parts.push({ x, y, vx:Math.cos(a)*s, vy:Math.sin(a)*s, life:rand(0.3, 0.7), max:0.7, size:rand(0.5, 1)*size, color });
  }
}
function processEvents(S) {
  for (const e of S.events) {
    if (e.type === 'banner') showBanner(e.text);
    else if (e.type === 'hit') { burst(e.x, e.y, e.color, 5, 160, 4); if (e.onHero) { fx.shake = Math.max(fx.shake, 7); fx.hurt = 0.35; } else fx.texts.push({ x:e.x + rand(-8, 8), y:e.y - 16, text:Math.round(e.amt), color:'#fff', life:0.6, size:13 }); }
    else if (e.type === 'death') { burst(e.x, e.y, e.color, e.big ? 40 : 16, e.big ? 360 : 220, e.big ? 8 : 5); if (e.big) fx.shake = Math.max(fx.shake, 12); }
    else if (e.type === 'text') fx.texts.push({ x:e.x, y:e.y, text:e.text, color:e.color, life:1, size:e.size || 16 });
    else if (e.type === 'ring') { fx.rings.push({ x:e.x, y:e.y, r:e.r, color:e.color, t:0 }); burst(e.x, e.y, e.color, 30, 380, 6); if (e.big) fx.shake = Math.max(fx.shake, 9); }
    else if (e.type === 'spark') burst(e.x, e.y, e.color, 4, 120, 3);
    else if (e.type === 'dash') burst(e.x, e.y, e.color, 12, 200, 5);
    else if (e.type === 'heroDown') { burst(e.x, e.y, e.color, 60, 420, 9); fx.shake = 16; }
  }
  S.events.length = 0;
}
function updateFx(dt) {
  for (let i = fx.parts.length - 1; i >= 0; i--) { const p = fx.parts[i]; p.life -= dt; p.x += p.vx*dt; p.y += p.vy*dt; p.vx *= 0.92; p.vy *= 0.92; if (p.life <= 0) fx.parts.splice(i, 1); }
  for (let i = fx.texts.length - 1; i >= 0; i--) { const t = fx.texts[i]; t.life -= dt; t.y -= 40*dt; if (t.life <= 0) fx.texts.splice(i, 1); }
  for (let i = fx.rings.length - 1; i >= 0; i--) { const r = fx.rings[i]; r.t += dt; if (r.t > 0.45) fx.rings.splice(i, 1); }
  fx.shake = Math.max(0, fx.shake - dt*40); fx.hurt = Math.max(0, fx.hurt - dt);
}

function drawHero(c, x, y, r, face, col, t, flash, alpha) {
  c.save(); c.translate(x, y); c.globalAlpha = alpha == null ? 1 : alpha;
  const g = c.createRadialGradient(0, 0, r*0.3, 0, 0, r*2.1); g.addColorStop(0, col.glow + '66'); g.addColorStop(1, col.glow + '00');
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, r*2.1, 0, 7); c.fill();
  c.fillStyle = col.accent;
  for (let i = 0; i < 5; i++) {
    const a = face + Math.PI + (i - 2)*0.45, L = r*(0.7 + 0.35*Math.sin(t*12 + i*1.7));
    c.beginPath(); c.moveTo(Math.cos(a - 0.28)*r*0.8, Math.sin(a - 0.28)*r*0.8);
    c.lineTo(Math.cos(a)*(r + L), Math.sin(a)*(r + L)); c.lineTo(Math.cos(a + 0.28)*r*0.8, Math.sin(a + 0.28)*r*0.8); c.fill();
  }
  const bg = c.createRadialGradient(-r*0.35, -r*0.35, r*0.1, 0, 0, r);
  bg.addColorStop(0, flash ? '#ffffff' : 'rgba(255,255,255,0.9)'); bg.addColorStop(0.3, flash ? '#ffffff' : col.body); bg.addColorStop(1, col.glow);
  c.fillStyle = bg; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
  c.lineWidth = 2.5; c.strokeStyle = 'rgba(0,0,0,0.45)'; c.stroke();
  for (const s of [-1, 1]) {
    const ea = face + s*0.5, ex = Math.cos(ea)*r*0.5, ey = Math.sin(ea)*r*0.5;
    c.fillStyle = '#fff'; c.beginPath(); c.arc(ex, ey, r*0.24, 0, 7); c.fill();
    c.fillStyle = '#1a0d05'; c.beginPath(); c.arc(ex + Math.cos(face)*r*0.09, ey + Math.sin(face)*r*0.09, r*0.12, 0, 7); c.fill();
  }
  c.restore();
}
function hpBar(x, y, w, frac, color) {
  ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x - w/2, y, w, 5);
  ctx.fillStyle = color; ctx.fillRect(x - w/2, y, w*clamp(frac, 0, 1), 5);
}
function drawMob(m, t) {
  const fl = m.flash > 0 || (m.st === 'wind' && Math.sin(t*40) > 0);
  const col = fl ? '#ffffff' : m.color, a = Math.atan2(m.vy || m.cvy, m.vx || m.cvx);
  ctx.save(); ctx.translate(m.x, m.y);
  if (m.st === 'wind') { ctx.strokeStyle = 'rgba(255,60,60,0.5)'; ctx.lineWidth = m.r*1.6; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(m.cvx*250, m.cvy*250); ctx.stroke(); }
  ctx.fillStyle = col; ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 2;
  ctx.beginPath();
  if (m.type === 'runner') { ctx.rotate(a); ctx.moveTo(m.r*1.3, 0); ctx.lineTo(-m.r, m.r); ctx.lineTo(-m.r*0.5, 0); ctx.lineTo(-m.r, -m.r); ctx.closePath(); }
  else if (m.type === 'shooter') { ctx.rotate(t*2); ctx.moveTo(0, -m.r*1.2); ctx.lineTo(m.r*1.2, 0); ctx.lineTo(0, m.r*1.2); ctx.lineTo(-m.r*1.2, 0); ctx.closePath(); }
  else if (m.type === 'brute') { ctx.rect(-m.r, -m.r*0.85, m.r*2, m.r*1.7); ctx.moveTo(-m.r, -m.r*0.6); ctx.lineTo(-m.r*1.3, -m.r*1.3); ctx.lineTo(-m.r*0.5, -m.r*0.85); ctx.moveTo(m.r, -m.r*0.6); ctx.lineTo(m.r*1.3, -m.r*1.3); ctx.lineTo(m.r*0.5, -m.r*0.85); }
  else ctx.arc(0, 0, m.r, 0, 7);
  ctx.fill(); ctx.stroke();
  ctx.restore();
  if (m.type !== 'runner') {   // angry eyes
    const ea = Math.atan2(m.vy, m.vx) || 0;
    for (const s of [-1, 1]) { ctx.fillStyle = '#fff'; const ex = m.x + Math.cos(ea + s*0.5)*m.r*0.45, ey = m.y + Math.sin(ea + s*0.5)*m.r*0.45; ctx.beginPath(); ctx.arc(ex, ey, m.r*0.22, 0, 7); ctx.fill(); ctx.fillStyle = '#300'; ctx.beginPath(); ctx.arc(ex + Math.cos(ea)*2, ey + Math.sin(ea)*2, m.r*0.11, 0, 7); ctx.fill(); }
  }
  if (m.hp < m.max) hpBar(m.x, m.y - m.r - 10, m.r*2, m.hp/m.max, '#ff5a5a');
}

function render(S, t) {
  const vw = W/zoom, vh = H/zoom, me = S && S.fighters.find(f => f.id === localId);
  const fx0 = me ? me.x : GAME.worldW/2 + Math.cos(t*0.2)*200, fy0 = me ? me.y : GAME.worldH/2 + Math.sin(t*0.2)*120;
  cam.x = vw >= GAME.worldW + 80 ? (GAME.worldW - vw)/2 : clamp(fx0 - vw/2, -40, GAME.worldW - vw + 40);
  cam.y = vh >= GAME.worldH + 80 ? (GAME.worldH - vh)/2 : clamp(fy0 - vh/2, -40, GAME.worldH - vh + 40);
  const sx = rand(-1, 1)*fx.shake, sy = rand(-1, 1)*fx.shake;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.fillStyle = '#070a16'; ctx.fillRect(0, 0, W, H);
  ctx.setTransform(DPR*zoom, 0, 0, DPR*zoom, (-cam.x + sx)*zoom*DPR, (-cam.y + sy)*zoom*DPR);
  ctx.drawImage(floor, 0, 0);
  if (S) {
    ctx.globalCompositeOperation = 'lighter';
    for (const f of S.fires) { const a = f.t/f.max, g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r); g.addColorStop(0, `rgba(255,170,40,${0.5*a})`); g.addColorStop(1, 'rgba(255,60,0,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 7); ctx.fill(); }
    ctx.globalCompositeOperation = 'source-over';
    for (const sp of S.spawns) if (sp.t < 0.9) { ctx.strokeStyle = sp.type === 'rival' ? '#ff3d7f' : '#ff5050'; ctx.lineWidth = 3; ctx.globalAlpha = 0.4 + 0.4*Math.sin(t*20); ctx.beginPath(); ctx.arc(sp.x, sp.y, 26 - sp.t*12, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; }
    ctx.font = '22px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of S.pickups) { ctx.globalAlpha = p.t < 3 ? 0.5 + 0.5*Math.sin(t*15) : 1; ctx.fillText('❤️', p.x, p.y + Math.sin(t*4 + p.x)*4); ctx.globalAlpha = 1; }
  }
  for (const p of PILLARS) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(p.x + 8, p.y + 10, p.r, p.r*0.9, 0, 0, 7); ctx.fill();
    const g = ctx.createRadialGradient(p.x - p.r*0.4, p.y - p.r*0.4, 4, p.x, p.y, p.r); g.addColorStop(0, '#5a5f7a'); g.addColorStop(1, '#262a40');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(255,120,40,0.4)'; ctx.lineWidth = 3; ctx.stroke();
  }
  if (S) {
    for (const m of S.mobs) { drawMob(m, t); if (m.burn > 0 && Math.random() < 0.3) burst(m.x, m.y, '#ff8a2a', 1, 60, 4); }
    for (const f of S.fighters) {
      if (!f.alive) continue;
      if (f.dashT > 0) burst(f.x, f.y, f.hero.colors.glow, 3, 80, 6);
      if (f.burn > 0 && Math.random() < 0.3) burst(f.x, f.y, '#ff8a2a', 1, 60, 4);
      const blink = f.team === 'hero' && f.inv > 0 && f.dashT <= 0 && Math.sin(t*50) > 0;
      drawHero(ctx, f.x, f.y, f.r, f.face, f.hero.colors, t, f.flash > 0, blink ? 0.45 : 1);
      if (f.team !== 'hero') {
        ctx.font = 'bold 13px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = f.hero.colors.accent; ctx.fillText('RIVAL ' + f.hero.name.toUpperCase(), f.x, f.y - f.r - 22);
        hpBar(f.x, f.y - f.r - 14, 50, f.hp/f.max, '#ff3d7f');
      }
    }
    for (const s of S.shots) {
      ctx.strokeStyle = s.color; ctx.globalAlpha = 0.45; ctx.lineWidth = s.r*1.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx*0.035, s.y - s.vy*0.035); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.x, s.y, s.r*0.6, 0, 7); ctx.fill();
      ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.globalAlpha = 0.7; ctx.fill(); ctx.globalAlpha = 1;
    }
  }
  for (const r of fx.rings) { const k = r.t/0.45; ctx.strokeStyle = r.color; ctx.globalAlpha = 1 - k; ctx.lineWidth = 14*(1 - k) + 2; ctx.beginPath(); ctx.arc(r.x, r.y, r.r*(0.3 + 0.7*k), 0, 7); ctx.stroke(); ctx.globalAlpha = 1; }
  ctx.globalCompositeOperation = 'lighter';
  for (const p of fx.parts) { ctx.globalAlpha = clamp(p.life/p.max, 0, 1); ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 7); ctx.fill(); }
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  for (const tx of fx.texts) { ctx.globalAlpha = clamp(tx.life*1.5, 0, 1); ctx.font = `900 ${tx.size}px system-ui`; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.strokeText(tx.text, tx.x, tx.y); ctx.fillStyle = tx.color; ctx.fillText(tx.text, tx.x, tx.y); }
  ctx.globalAlpha = 1;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (S && me) {   // arrows to off-screen enemies
    for (const e of enemiesOf(S)) {
      const px = (e.x - cam.x)*zoom, py = (e.y - cam.y)*zoom;
      if (px > 0 && px < W && py > 0 && py < H) continue;
      const cx = clamp(px, 18, W - 18), cy = clamp(py, 80, H - 18), a = Math.atan2(py - H/2, px - W/2);
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(a); ctx.fillStyle = e.kind === 'fighter' ? '#ff3d7f' : 'rgba(255,80,80,0.75)';
      const s = e.kind === 'fighter' ? 11 : 7; ctx.beginPath(); ctx.moveTo(s, 0); ctx.lineTo(-s, s*0.7); ctx.lineTo(-s, -s*0.7); ctx.fill(); ctx.restore();
    }
  }
  if (fx.hurt > 0) { const g = ctx.createRadialGradient(W/2, H/2, Math.min(W, H)*0.3, W/2, H/2, Math.max(W, H)*0.7); g.addColorStop(0, 'rgba(255,0,0,0)'); g.addColorStop(1, `rgba(255,0,0,${fx.hurt})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
}

/* =========================== 4. UI & MAIN LOOP =========================== */
const localId = 'p1';
let S = null, state = 'title', overT = 0, bannerT = null;
const HERO = CFG.heroes[CFG.selectedHero];
const loadBest = () => { try { return +localStorage.getItem(GAME.bestKey) || 0; } catch (_) { return 0; } };
const saveBest = v => { try { localStorage.setItem(GAME.bestKey, String(v)); } catch (_) {} };
const show = (id, on) => $(id).classList.toggle('hidden', !on);

function showBanner(text) {
  const b = $('banner'); b.textContent = text; b.classList.add('show');
  clearTimeout(bannerT); bannerT = setTimeout(() => b.classList.remove('show'), 1600);
}
function setupTitle() {
  $('tName').textContent = HERO.name; $('hudName').textContent = HERO.name;
  $('tTitle').textContent = HERO.title + ' · ' + HERO.vibe;
  $('tStats').innerHTML = ['speed','power','health','special'].map(k => `<span>${k}</span><div class="sbar"><i style="width:${HERO.stats[k]*10}%"></i></div>`).join('');
  $('tAbilities').innerHTML = `${HERO.attack.icon} <b>${HERO.attack.name}</b> – main attack<br>${HERO.special.icon} <b>${HERO.special.name}</b> – blast that burns and clears bullets<br>${HERO.dash.icon} <b>${HERO.dash.name}</b> – dodge through danger, leaves fire`;
  $('icAttack').textContent = HERO.attack.icon; $('icSpecial').textContent = HERO.special.icon; $('icDash').textContent = HERO.dash.icon;
  $('roster').innerHTML = `<div class="slot on">1<small>${HERO.name}</small></div>` + CFG.upcoming.map((n, i) => `<div class="slot">🔒<small>${n}</small></div>`).join('');
  $('tBest').textContent = loadBest();
}
function startGame() {
  S = createState([{ id:localId, heroKey:CFG.selectedHero, controller:'local' }]);
  fx.parts.length = fx.texts.length = fx.rings.length = 0; fx.shake = fx.hurt = 0; overT = 0;
  state = 'play'; show('title', false); show('over', false); show('pause', false); show('hud', true);
}
function finishGame() {
  state = 'over';
  const me = S.fighters.find(f => f.id === localId), score = me.score, best = loadBest(), isNew = score > best;
  if (isNew) saveBest(score);
  $('oTitle').textContent = S.result.survived ? "Time's up – you survived! 🏆" : 'Defeated! 💀';
  $('oScore').textContent = score; show('oNew', isNew);
  $('oStats').innerHTML = `<div>Wave reached<b>${S.wave}</b></div><div>Knockouts<b>${me.kills}</b></div><div>Best combo<b>x${me.bestCombo}</b></div><div>Best score<b>${Math.max(score, best)}</b></div>`;
  show('hud', false); show('over', true);
}
function togglePause() {
  if (state === 'play') { state = 'pause'; show('pause', true); }
  else if (state === 'pause') { state = 'play'; show('pause', false); }
}
$('btnPlay').onclick = startGame; $('btnAgain').onclick = startGame;
$('btnMenu').onclick = $('btnQuit').onclick = () => { state = 'title'; S = null; show('over', false); show('pause', false); show('hud', false); show('title', true); setupTitle(); };
$('btnResume').onclick = togglePause; $('btnPause').onclick = togglePause;
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') togglePause(); });

const lastCd = {};
function updateHud(me) {
  $('hpFill').style.width = (me.hp/me.max*100) + '%'; $('hpText').textContent = Math.ceil(me.hp) + ' / ' + Math.round(me.max);
  const tl = Math.ceil(S.timeLeft); $('timer').textContent = Math.floor(tl/60) + ':' + String(tl % 60).padStart(2, '0');
  $('timer').classList.toggle('low', tl <= 15); $('wave').textContent = 'Wave ' + S.wave;
  $('score').textContent = me.score; $('combo').textContent = me.combo > 1 ? `COMBO x${me.combo}` : '';
  for (const [id, cd, max] of [['btnSpecial', me.spCd, me.st.specialCd], ['btnDash', me.dashCd, HERO.dash.cooldown]]) {
    const v = clamp(cd/max, 0, 1), el = $(id); el.style.setProperty('--cd', v);
    if (lastCd[id] > 0 && v === 0) { el.classList.remove('ready'); void el.offsetWidth; el.classList.add('ready'); }
    lastCd[id] = v;
  }
}
const pv = $('preview').getContext('2d');
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last)/1000), t = now/1000; last = now;
  if (state === 'play') {
    const me = S.fighters.find(f => f.id === localId);
    const inputs = {}; if (me && me.alive) inputs[localId] = readLocalInput(S, me);
    step(S, inputs, dt);
    if (S.over && (overT += dt) > 1.2) finishGame();
  }
  if (S) processEvents(S);
  updateFx(dt);
  render(state === 'title' ? null : S, t);
  if (S && (state === 'play' || state === 'pause')) updateHud(S.fighters.find(f => f.id === localId));
  if (state === 'title') { pv.clearRect(0, 0, 160, 160); drawHero(pv, 80, 84, 40, Math.PI/2 + Math.sin(t)*0.6, HERO.colors, t, false); }
  requestAnimationFrame(frame);
}
setupTitle();
requestAnimationFrame(frame);

// Exposed for testing / future multiplayer wiring.
window.HeroArena = { createState, step, heroStats, GAME };
})();
