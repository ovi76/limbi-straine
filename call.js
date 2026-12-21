'use strict';

/* =========================================================================
   Apel video cu un personaj (Marco).
   Dialogurile sunt gata scrise în data/<limba>-apel.json (câmpul "call" din
   data/languages.json). Nu folosește AI: personajul înțelege răspunsurile
   prevăzute în dialog (cuvinte-cheie), iar ghidul în română caută printre ele
   ce ai vrut să spui.
   Rute: #/it/apel                 -> alegi nivelul și tema
         #/it/apel/<tema>/<nivel>  -> apelul
   Folosește din app.js: app, esc, normalize, levenshtein, listen, Recognition,
   setHeader, getJSON, loadProgress, saveScore, go, viewError.
   ========================================================================= */

const LEVELS = {
  usor: { name: 'Ușor', icon: '🟢', rank: 0, rate: 0.72, desc: 'Vorbește rar. Vezi tot ce spune, în italiană și în română, plus variante de răspuns.' },
  mediu: { name: 'Mediu', icon: '🟡', rank: 1, rate: 0.9, desc: 'Vorbește normal și pune mai multe întrebări. Vezi textul în italiană; traducerea și variantele apar doar când le ceri.' },
  greu: { name: 'Greu', icon: '🔴', rank: 2, rate: 1.02, desc: 'Ca un apel adevărat: fără text pe ecran și cele mai multe întrebări. Ajutorul în română e tot acolo.' }
};
const LEVEL_KEY = 'limbi-apel-nivel';

// Ce se întâmplă când părăsești ecranul (oprim camera, vocea, soneria…)
let activeCleanup = null;
function runCleanup() {
  if (!activeCleanup) return;
  const f = activeCleanup;
  activeCleanup = null;
  try { f(); } catch { /* ignorăm */ }
}

// Ține ecranul aprins cât timp ești în apel (Wake Lock). Întoarce funcția de oprire.
function keepScreenOn() {
  let lock = null;
  let on = true;
  const ask = async () => {
    if (!on || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try { lock = await navigator.wakeLock.request('screen'); } catch { /* ignorăm */ }
  };
  const onVis = () => { if (document.visibilityState === 'visible') ask(); };
  document.addEventListener('visibilitychange', onVis);
  ask();
  return () => {
    on = false;
    document.removeEventListener('visibilitychange', onVis);
    if (lock) { lock.release().catch(() => {}); lock = null; }
  };
}

// Rotirea ecranului în apel.
// La „Răspunde” trecem pe tot ecranul și urmărim poziția telefonului cu senzorul,
// așa că se rotește singur chiar dacă „Rotire automată” e oprită. Butonul 🔄 o forțează manual.
let landLocked = false;
let manualRot = false;
const goFullscreen = () => (!document.fullscreenElement && document.documentElement.requestFullscreen
  ? document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {})
  : Promise.resolve());
function lockTo(o) {
  try { return screen.orientation.lock(o).then(() => { landLocked = true; return true; }, () => false); } catch { return Promise.resolve(false); }
}
async function toggleLandscape() {
  manualRot = true;
  const isLand = (screen.orientation?.type || '').startsWith('landscape');
  await goFullscreen();
  const ok = await lockTo(isLand ? 'portrait' : 'landscape');
  if (ok) return '';
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  return 'Telefonul nu lasă aplicația să se rotească singură. Pornește „Rotire automată” din bara de sus și întoarce telefonul.';
}
function releaseLandscape() {
  manualRot = false;
  if (landLocked) { landLocked = false; try { screen.orientation.unlock(); } catch { /* ignorăm */ } }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && landLocked) { landLocked = false; try { screen.orientation.unlock(); } catch { /* ignorăm */ } }
});
// Pornește la „Răspunde” (trebuie chemată direct din apăsarea butonului). Întoarce funcția de oprire.
function autoRotate() {
  let on = true; let current = null; let want = null; let timer = null;
  const onMotion = (e) => {
    const g = e.accelerationIncludingGravity;
    if (!on || manualRot || !g || g.x == null || g.y == null) return;
    const ax = Math.abs(g.x); const ay = Math.abs(g.y);
    let w = null;
    if (ax > 5.5 && ax > ay * 1.5) w = 'landscape';
    else if (ay > 5.5 && ay > ax * 1.5) w = 'portrait';
    if (!w || w === current) { want = null; clearTimeout(timer); return; }
    if (w === want) return;
    want = w;
    clearTimeout(timer);
    timer = setTimeout(() => { current = want; want = null; if (on && !manualRot) lockTo(current); }, 700);
  };
  goFullscreen().then(() => { if (on) window.addEventListener('devicemotion', onMotion); });
  return () => { on = false; clearTimeout(timer); window.removeEventListener('devicemotion', onMotion); releaseLandscape(); };
}

async function getCall(lang) {
  if (!lang.call) return null;
  if (!lang._callData) lang._callData = await getJSON(lang.call);
  return lang._callData;
}

/* ---------- vocea ---------- */
function voiceFor(code) {
  if (!('speechSynthesis' in window)) return null;
  const all = speechSynthesis.getVoices();
  const base = code.slice(0, 2).toLowerCase();
  // vocea aleasă de tine în setările apelului cu AI
  const pref = localStorage.getItem(`limbi-voce-${base}`);
  const mine = pref && all.find((v) => v.name === pref);
  if (mine) return mine;
  return all.find((v) => v.lang.replace('_', '-').toLowerCase() === code.toLowerCase())
    || all.find((v) => v.lang.toLowerCase().startsWith(base)) || null;
}

// Spune un text și așteaptă să termine. Pe unele telefoane „onend” nu vine,
// așa că avem și un ceas de siguranță.
function sayAsync(text, code, rate = 0.9) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window) || !text) { resolve(); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = code;
    u.rate = rate;
    const v = voiceFor(code);
    if (v) u.voice = v;
    let done = false;
    const safety = setTimeout(() => finish(), 2500 + (text.length * 110) / rate);
    function finish() { if (done) return; done = true; clearTimeout(safety); resolve(); }
    u.onend = finish;
    u.onerror = finish;
    speechSynthesis.speak(u);
  });
}

/* ---------- personajul (desen SVG) ---------- */
let avatarCount = 0;
function avatarSVG() {
  const n = ++avatarCount;
  return `
<svg class="avatar" viewBox="0 0 300 360" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Personajul">
  <defs>
    <linearGradient id="wall${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7dcbc"/><stop offset="1" stop-color="#e8b88e"/></linearGradient>
    <linearGradient id="sky${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7cc4f5"/><stop offset="1" stop-color="#dff2ff"/></linearGradient>
  </defs>
  <rect width="300" height="360" fill="url(#wall${n})"/>
  <g class="room">
    <rect x="198" y="26" width="84" height="112" rx="6" fill="url(#sky${n})" stroke="#fff6ea" stroke-width="7"/>
    <path d="M206 132 q16 -30 34 -6 q10 -22 36 -8 v14 h-70z" fill="#c98b5e" opacity=".75"/>
    <circle cx="225" cy="112" r="11" fill="#d9a06b" opacity=".85"/>
    <line x1="240" y1="26" x2="240" y2="138" stroke="#fff6ea" stroke-width="5"/>
    <rect x="16" y="250" width="40" height="44" rx="6" fill="#c0603a"/>
    <ellipse cx="26" cy="236" rx="10" ry="24" fill="#3f8f57" transform="rotate(-18 26 236)"/>
    <ellipse cx="46" cy="232" rx="10" ry="26" fill="#2f7a47" transform="rotate(16 46 232)"/>
    <ellipse cx="36" cy="226" rx="9" ry="28" fill="#4aa366"/>
  </g>
  <g class="body">
    <path d="M30 360 C40 282 94 258 150 258 C206 258 260 282 270 360Z" fill="#2d5f8f"/>
    <path d="M122 260 L150 298 L178 260Z" fill="#e2a97f"/>
    <path d="M116 258 L150 300 L184 258 L170 252 L150 280 L130 252Z" fill="#f4f6f8"/>
  </g>
  <g class="head">
    <rect x="131" y="206" width="38" height="64" rx="16" fill="#eab48b"/>
    <ellipse cx="87" cy="158" rx="10" ry="16" fill="#e8b58e"/>
    <ellipse cx="213" cy="158" rx="10" ry="16" fill="#e8b58e"/>
    <path d="M87 150 C87 220 112 240 150 240 C188 240 213 220 213 150 C213 104 186 82 150 82 C114 82 87 104 87 150Z" fill="#f0c49c"/>
    <path d="M92 168 C96 214 120 238 150 238 C180 238 204 214 208 168 C202 198 186 210 170 208 Q150 222 130 208 C114 210 98 198 92 168Z" fill="#3b2416" opacity=".22"/>
    <path d="M86 142 C80 92 110 62 152 62 C194 62 222 92 214 142 C210 122 204 108 196 102 C176 92 132 90 110 100 C98 108 90 122 86 142Z" fill="#2a1a10"/>
    <path d="M86 142 L88 160 L94 158 L94 132Z M214 142 L212 160 L206 158 L206 132Z" fill="#2a1a10"/>
    <path class="brow brow-l" d="M108 124 Q124 116 140 122" fill="none" stroke="#2a1a10" stroke-width="6.5" stroke-linecap="round"/>
    <path class="brow brow-r" d="M160 122 Q176 116 192 124" fill="none" stroke="#2a1a10" stroke-width="6.5" stroke-linecap="round"/>
    <g class="eye">
      <ellipse cx="126" cy="147" rx="11.5" ry="12.5" fill="#fff"/>
      <g class="iris"><circle cx="127" cy="148" r="7.5" fill="#5a3520"/><circle cx="127" cy="148" r="3.4" fill="#1d120b"/><circle cx="130" cy="145" r="2.3" fill="#fff"/></g>
      <path d="M113 141 Q126 131 139 141" fill="none" stroke="#2a1a10" stroke-width="2.5" stroke-linecap="round"/>
    </g>
    <g class="eye">
      <ellipse cx="174" cy="147" rx="11.5" ry="12.5" fill="#fff"/>
      <g class="iris"><circle cx="175" cy="148" r="7.5" fill="#5a3520"/><circle cx="175" cy="148" r="3.4" fill="#1d120b"/><circle cx="178" cy="145" r="2.3" fill="#fff"/></g>
      <path d="M161 141 Q174 131 187 141" fill="none" stroke="#2a1a10" stroke-width="2.5" stroke-linecap="round"/>
    </g>
    <path d="M150 154 Q145 170 152 174" fill="none" stroke="#d29873" stroke-width="3" stroke-linecap="round"/>
    <circle cx="112" cy="178" r="11" fill="#e07a6a" opacity=".12"/>
    <circle cx="188" cy="178" r="11" fill="#e07a6a" opacity=".12"/>
    <path d="M128 186 Q150 176 172 186 Q160 183 150 185 Q140 183 128 186Z" fill="#2a1a10" opacity=".8"/>
    <path class="mouth-closed" d="M134 195 Q150 206 166 195" fill="none" stroke="#9b3b33" stroke-width="4.5" stroke-linecap="round"/>
    <g class="mouth-open">
      <path d="M133 190 Q150 192 167 190 Q162 214 150 214 Q138 214 133 190Z" fill="#7a1f2b"/>
      <rect x="138" y="190" width="24" height="5" rx="2" fill="#fff"/>
      <ellipse cx="150" cy="207" rx="8" ry="4" fill="#e0707a"/>
    </g>
  </g>
</svg>`;
}

// Animația gurii cât timp vorbește
function makeMouth(wrap) {
  const open = wrap.querySelector('.mouth-open');
  let timer = null;
  return {
    start() {
      if (timer) return;
      wrap.classList.add('talking');
      timer = setInterval(() => {
        const s = Math.random() < 0.18 ? 0.15 : 0.35 + Math.random() * 0.75;
        open.style.transform = `scaleY(${s.toFixed(2)})`;
      }, 115);
    },
    stop() {
      clearInterval(timer);
      timer = null;
      wrap.classList.remove('talking');
      open.style.transform = '';
    }
  };
}

/* ---------- potrivirea răspunsurilor ---------- */
const NUM_RE = /^(\d+|uno|una|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove|vent\w*|trent\w*|quarant\w*|cinquant\w*|sessant\w*|settant\w*|ottant\w*|novant\w*|cento\w*)$/;

function phraseHit(n, key) {
  const tokens = n.split(' ');
  if (key === '#num') return tokens.some((t) => NUM_RE.test(t));
  const k = normalize(key);
  if (!k) return false;
  if (` ${n} `.includes(` ${k} `)) return true;
  if (!k.includes(' ') && k.length >= 5) return tokens.some((t) => levenshtein(t, k) <= 1);
  return false;
}

function findReply(heard, step) {
  for (const h of heard) {
    const n = normalize(h);
    if (!n) continue;
    const r = step.replies.find((rep) => (rep.match || []).some((k) => phraseHit(n, k)));
    if (r) return r;
  }
  return null;
}

const REPEAT_KEYS = ['ripetere', 'ripeti', 'ripeta', 'non ho capito', 'non capisco', 'piu piano', 'piu lentamente', 'lentamente', 'piu lento', 'come scusa', 'cosa hai detto', 'scusa come'];
const isRepeatRequest = (heard) => heard.some((h) => { const n = normalize(h); return REPEAT_KEYS.some((k) => phraseHit(n, k)); });

const titleCase = (s) => s.split(' ').filter(Boolean).slice(0, 3).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

// Din „mi chiamo ovidio” scoate „Ovidio”
function captureAfter(text, reply) {
  const n = normalize(text);
  const keys = (reply.match || []).filter((k) => k !== '#num').map(normalize).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    const pos = ` ${n} `.indexOf(` ${k} `);
    if (pos >= 0) {
      const rest = n.slice(pos + k.length).trim();
      if (rest) return titleCase(rest);
    }
  }
  return null;
}

/* ---------- ghidul în română ---------- */
const RO_STOP = new Set(('vreau vrea vrei as sa ii il ei lui le ca de la in cu si eu tu el ea ma te se mi imi iti ti un o niste ce cum ' +
  'cand unde e este sunt esti am ai are pe din pentru care asta acest aceasta acum doar foarte spun zic spune zice raspund raspunde ' +
  'raspunsul marco lui giulia giuliei ei intreb intrebe intreaba lu dar deci adica ar fi fie al ale a').split(' '));
const roWords = (text) => normalize(text).split(' ').filter((w) => w.length > 1 && !RO_STOP.has(w));
const stem = (w) => w.slice(0, 5);

function scoreReply(n, words, reply) {
  let score = 0;
  const keys = [reply.ro, ...(reply.ro_keys || [])];
  const own = new Set();
  keys.forEach((k) => {
    const kn = normalize(k);
    if (kn.includes(' ') && ` ${n} `.includes(` ${kn} `)) score += 2;
    // cuvinte-cheie scurte („din”, „am”, „nu”) contează doar dacă sunt chiar cheia
    else if (!kn.includes(' ') && RO_STOP.has(kn) && ` ${n} `.includes(` ${kn} `)) score += 1;
    roWords(k).forEach((w) => own.add(stem(w)));
  });
  words.forEach((w) => { if (own.has(stem(w))) score += 1; });
  return { score, own };
}

function coachLookup(text, step, data, lang) {
  const n = normalize(text);
  if (!n) return { type: 'none' };
  if (n === 'nu stiu' || n === 'ajutor' || n.startsWith('nu stiu ce') || n.includes('nu am idee') || n.includes('habar n')) return { type: 'all' };
  const words = roWords(text);
  let best = null;
  step.replies.filter((r) => !r.hidden).forEach((r) => {
    const { score, own } = scoreReply(n, words, r);
    if (score > 0 && (!best || score > best.score)) best = { score, reply: r, own };
  });
  if (best) {
    let it = best.reply.it;
    // „mă numesc Ovidiu” -> „Mi chiamo Ovidiu”
    if (it.includes('…')) {
      const original = text.split(/\s+/).filter((w) => {
        const wn = normalize(w);
        return wn && wn.length > 1 && !RO_STOP.has(wn) && !best.own.has(stem(wn));
      });
      if (original.length >= 1 && original.length <= 3) it = it.replace('…', original.join(' ').replace(/[.,!?]/g, ''));
    }
    return { type: 'reply', reply: best.reply, it };
  }
  const pb = (data.phrasebook || []).find((p) => p.keys.some((k) => (p.exact ? n === k : ` ${n} `.includes(` ${k} `))));
  if (pb) return { type: 'phrase', reply: pb, it: pb.it };
  // poate e un cuvânt din lecții (ex. „roșu”)
  const found = [];
  (lang.categories || []).forEach((c) => (c.subcategories || []).forEach((s) => (s.items || []).forEach((it) => {
    const itemWords = roWords(it.ro);
    if (itemWords.length && words.some((w) => itemWords.some((iw) => iw === w || (w.length >= 4 && stem(iw) === stem(w))))) {
      if (!found.some((f) => f.word === it.word)) found.push(it);
    }
  })));
  if (found.length) return { type: 'vocab', items: found.slice(0, 4) };
  return { type: 'none' };
}

/* ---------- soneria ---------- */
function makeRingtone() {
  let ctx = null;
  let timer = null;
  function beep(t0) {
    [0, 0.45].forEach((d) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = d ? 660 : 523;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.18, t0 + d + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.38);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + d);
      o.stop(t0 + d + 0.4);
    });
  }
  return {
    start() {
      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        beep(ctx.currentTime + 0.05);
        timer = setInterval(() => beep(ctx.currentTime + 0.05), 2600);
      } catch { /* fără sunet */ }
    },
    stop() {
      clearInterval(timer);
      timer = null;
      if (ctx) { ctx.close().catch(() => {}); ctx = null; }
    }
  };
}

/* ---------- ecran: alegi nivelul și tema ---------- */
async function viewCallSetup(lang) {
  setHeader('📹 Apel video', `#/${lang.code}`);
  const data = await getCall(lang);
  if (!data) return viewError('Pentru această limbă nu există încă apeluri.');
  const ch = data.character;
  let level = LEVELS[localStorage.getItem(LEVEL_KEY)] ? localStorage.getItem(LEVEL_KEY) : 'usor';

  function render() {
    const progress = loadProgress();
    app.innerHTML = `
      <div class="call-hero">
        <div class="hero-face">${avatarSVG()}</div>
        <div>
          <div class="word">${esc(ch.name)} · ${esc(ch.city)} ${esc(lang.flag)}</div>
          <div class="note">${esc(ch.about)}</div>
        </div>
      </div>
      <p class="section-title">1. Alege nivelul</p>
      <div class="levels">
        ${Object.entries(LEVELS).map(([k, l]) => `
          <button class="level-btn ${k === level ? 'active' : ''}" data-level="${k}">${l.icon} ${l.name}</button>`).join('')}
      </div>
      <p class="level-desc">${esc(LEVELS[level].desc)}</p>
      <p class="section-title">2. Alege tema și sun-o</p>
      <div class="list">
        ${data.themes.map((t) => {
          const p = progress[`${lang.code}/apel/${t.id}/${level}`];
          return `
          <a class="word-row theme-row" href="#/${lang.code}/apel/${esc(t.id)}/${level}">
            <span class="theme-icon">${esc(t.icon)}</span>
            <div class="word-main">
              <div class="word">${esc(t.name)}</div>
              <div class="note">${esc(t.scene)}</div>
              ${p ? `<div class="note">Record: ${p.best}% răspunsuri singur</div>` : ''}
            </div>
            <span class="call-go">📞</span>
          </a>`;
        }).join('')}
      </div>
      ${Recognition ? '' : '<p class="footer-note">⚠️ Browserul acesta nu te poate asculta. Deschide aplicația în <b>Google Chrome</b> ca să vorbești; până atunci poți scrie răspunsurile.</p>'}
      <p class="footer-note">Sfat: oricând în timpul apelului poți spune în italiană <b>„Puoi ripetere?”</b> (poți repeta?) sau <b>„Più piano”</b> (mai rar).</p>`;
    app.querySelectorAll('[data-level]').forEach((b) => {
      b.onclick = () => { level = b.dataset.level; localStorage.setItem(LEVEL_KEY, level); render(); };
    });
  }
  render();
}

/* ---------- ecran: apelul ---------- */
async function viewCall(lang, themeId, levelKey) {
  const data = await getCall(lang);
  if (!data) return viewError('Pentru această limbă nu există încă apeluri.');
  const theme = data.themes.find((t) => t.id === themeId);
  if (!theme) return viewError('Tema nu a fost găsită.');
  const level = LEVELS[levelKey] ? levelKey : 'usor';
  const L = LEVELS[level];
  const ch = data.character;
  const back = `#/${lang.code}/apel`;
  setHeader(`${theme.icon} ${theme.name}`, back);

  const steps = theme.steps.filter((s) => !s.min || LEVELS[s.min].rank <= L.rank);
  const vars = { ...(data.defaults || {}) };
  const fill = (s) => String(s || '').replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const log = [];
  let idx = -1;
  let step = null;
  let fails = 0;
  let helped = false;
  let busy = false;
  let listening = false;
  let ended = false;
  let started = 0;
  let clock = null;
  let camStream = null;
  let line = { it: '', ro: '' };
  let showIt = level !== 'greu';
  let showRo = level === 'usor';

  app.innerHTML = `
    <div class="call" id="call">
      <div class="call-top">
        <div>
          <div class="call-name">${esc(ch.name)}</div>
          <div class="call-sub">📍 ${esc(ch.city)} · <span id="clock">te sună…</span></div>
        </div>
        <div class="top-right">
          <button class="cam-btn" id="rotBtn" aria-label="Culcă ecranul">🔄</button>
          <button class="cam-btn" id="camBtn" aria-label="Pornește camera">📷</button>
        </div>
      </div>
      <div class="call-stage">
        <div class="avatar-wrap ringing" id="face">${avatarSVG()}</div>
        <div class="pip" id="pip"><video id="cam" autoplay playsinline muted></video><span>🙂<br>Tu</span></div>
        <div class="level-chip">${L.icon} ${L.name} · ${esc(theme.icon)} ${esc(theme.name)}</div>
        <div class="subs subs-over" id="subs"></div>
      </div>

      <div class="ring" id="ring">
        <p class="ring-title">${esc(ch.name)} te sună…</p>
        <p class="ring-scene">${esc(theme.scene)}</p>
        <div class="ring-btns">
          <div><button class="round red" id="decline" aria-label="Respinge">📞</button><span>Respinge</span></div>
          <div><button class="round green" id="accept" aria-label="Răspunde">📞</button><span>Răspunde</span></div>
        </div>
      </div>

      <div class="call-ui" id="ui" hidden>
        <div class="chips" id="chips" hidden></div>
        <div class="you" id="you"></div>
        <div class="status" id="status"></div>
        <form class="type-form" id="typeForm" ${Recognition ? 'hidden' : ''} autocomplete="off">
          <input id="typeInput" type="text" lang="${esc(lang.tts)}" placeholder="Scrie răspunsul în ${esc(lang.name.toLowerCase())}…"
            autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="send">
          <button class="send" aria-label="Trimite">➤</button>
        </form>
        <div class="controls">
          <button class="ctl" id="helpBtn"><span>🇷🇴</span>Ajutor</button>
          <button class="ctl" id="repeatBtn"><span>🔁</span>Repetă</button>
          ${Recognition ? '<button class="ctl mic-ctl" id="micBtn" aria-label="Vorbește">🎤</button>' : ''}
          <button class="ctl" id="typeBtn"><span>⌨️</span>Scrie</button>
          <button class="ctl hang" id="hangBtn"><span>📞</span>Închide</button>
        </div>
      </div>

      <div class="sheet" id="sheet" hidden>
        <div class="sheet-head"><b>🇷🇴 Ghidul tău</b><button class="sheet-x" id="sheetX" aria-label="Închide">✕</button></div>
        <div class="coach" id="coach"></div>
        <div class="coach-out" id="coachOut"></div>
        ${Recognition ? '<button class="btn primary" id="roMic">🎤 Spune-mi în română ce vrei</button>' : ''}
        <form class="answer ro-form" id="roForm" autocomplete="off">
          <input id="roInput" type="text" lang="ro" placeholder="…sau scrie aici în română" autocomplete="off">
          <button class="btn send-ro" aria-label="Caută">➤</button>
        </form>
        <p class="section-title">Ce poți răspunde acum</p>
        <div class="list" id="opts"></div>
      </div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const face = $('face');
  const mouth = makeMouth(face);
  const ring = makeRingtone();
  const subs = $('subs');
  const status = $('status');
  const chips = $('chips');
  const sheet = $('sheet');

  function stopCam() {
    if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; }
    $('pip')?.classList.remove('on');
  }
  let releaseScreen = () => {};
  let stopRotate = releaseLandscape;
  activeCleanup = () => {
    ended = true;
    releaseScreen();
    stopRotate();
    ring.stop();
    mouth.stop();
    clearInterval(clock);
    stopCam();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  };

  function setMood(m) {
    face.classList.remove('listening', 'happy', 'confused', 'ringing');
    if (m) face.classList.add(m);
  }

  function renderSubs() {
    subs.innerHTML = `
      ${showIt ? `<div class="sub-it">${esc(line.it)}</div>` : '<button class="sub-btn" id="showIt">💬 Arată ce a spus</button>'}
      ${showIt ? (showRo ? `<div class="sub-ro">🇷🇴 ${esc(line.ro)}</div>` : '<button class="sub-btn" id="showRo">🇷🇴 Ce înseamnă?</button>') : ''}`;
    const a = $('showIt');
    if (a) a.onclick = () => { showIt = true; renderSubs(); };
    const b = $('showRo');
    if (b) b.onclick = () => { showRo = true; renderSubs(); };
  }

  async function giulia(it, ro, rateMul = 1) {
    if (ended) return;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    line = { it, ro };
    renderSubs();
    mouth.start();
    await sayAsync(it, lang.tts, L.rate * rateMul);
    mouth.stop();
  }

  const visibleReplies = () => step.replies.filter((r) => !r.hidden);
  function replyCard(r, cls = '') {
    return `
      <div class="word-row ${cls}">
        <div class="word-main">
          <div class="word">${esc(r.it)}</div>
          ${r.pron ? `<div class="pron">[${esc(r.pron)}]</div>` : ''}
          <div class="trans">${esc(r.ro)}</div>
          ${r.fill ? `<div class="note">În loc de „…” spui ${esc(r.fill)}.</div>` : ''}
        </div>
        ${speakBtn(r.it.replace('…', ''), lang.tts)}
      </div>`;
  }
  function showChips() {
    chips.hidden = false;
    chips.innerHTML = `<div class="chips-title">Poți răspunde:</div>
      ${visibleReplies().map((r) => `
        <button class="chip" data-speak="${esc(r.it.replace('…', ''))}" data-lang="${esc(lang.tts)}">
          <b>${esc(r.it)}</b>${showRo || level === 'usor' ? `<small>${esc(r.ro)}</small>` : ''}
        </button>`).join('')}`;
  }

  function readyToAnswer(msg) {
    if (ended || listening) return;
    setMood(null);
    status.textContent = msg || (Recognition ? 'Apasă 🎤 și răspunde-i' : 'Scrie răspunsul și apasă ➤');
  }

  async function goStep(i) {
    idx = i;
    step = steps[i];
    if (!step) return endCall(true);
    fails = 0;
    helped = false;
    showIt = level !== 'greu';
    showRo = level === 'usor';
    chips.hidden = true;
    $('you').textContent = '';
    status.textContent = '';
    busy = true;
    await giulia(fill(step.say), fill(step.ro));
    busy = false;
    if (level === 'usor') showChips();
    readyToAnswer();
  }

  async function repeatSlow(withIntro) {
    busy = true;
    if (withIntro) await giulia(data.repeatIntro.it, data.repeatIntro.ro);
    await giulia(fill(step.say), fill(step.ro), 0.8);
    busy = false;
    readyToAnswer();
  }

  async function handleAnswer(heard) {
    if (busy || ended || !step) return;
    const text = (heard[0] || '').trim();
    if (!text) { readyToAnswer('Nu am auzit nimic. Mai încearcă, puțin mai tare.'); return; }
    $('you').innerHTML = `Tu: „${esc(text)}”`;

    if (isRepeatRequest(heard)) return repeatSlow(true);
    const reply = findReply(heard, step);
    if (reply && reply.action === 'repeat') return repeatSlow(true);

    if (reply || step.any) {
      if (reply && reply.capture) {
        const v = captureAfter(text, reply);
        if (v) { vars[reply.capture] = v; vars[`${reply.capture}_ro`] = v; }
      } else if (!reply && step.anyCapture && text.split(/\s+/).length <= 3) {
        vars[step.anyCapture] = titleCase(normalize(text));
        vars[`${step.anyCapture}_ro`] = vars[step.anyCapture];
      }
      log.push({ say: fill(step.say), ro: fill(step.ro), you: text, firstTry: fails === 0 && !helped, model: reply || visibleReplies()[0] });
      chips.hidden = true;
      status.textContent = '';
      setMood('happy');
      busy = true;
      const r = reply && reply.react ? { it: reply.react, ro: reply.react_ro } : reply ? pick(data.praise) : data.anyReact;
      await giulia(fill(r.it), fill(r.ro));
      busy = false;
      if (ended) return;
      if (step.last) return endCall(true);
      setTimeout(() => goStep(idx + 1), 350);
      return;
    }

    fails++;
    setMood('confused');
    busy = true;
    const nu = pick(data.notUnderstood);
    await giulia(nu.it, nu.ro);
    line = { it: fill(step.say), ro: fill(step.ro) };
    renderSubs();
    busy = false;
    if (ended) return;
    if (fails >= 2) {
      openHelp('Nu-i nimic, se întâmplă! Uite cum îi poți răspunde.');
    } else if (level === 'greu') {
      readyToAnswer('Mai încearcă, sau apasă 🇷🇴 Ajutor.');
    } else {
      showChips();
      readyToAnswer('Mai încearcă. Uite câteva variante 👆');
    }
  }

  async function startListening() {
    if (ended || listening || busy) return;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    const mic = $('micBtn');
    listening = true;
    mic.classList.add('listening');
    setMood('listening');
    status.textContent = 'Te ascult…';
    try {
      const heard = await listen(lang.tts);
      listening = false;
      mic.classList.remove('listening');
      await handleAnswer(heard);
    } catch (err) {
      listening = false;
      mic.classList.remove('listening');
      readyToAnswer(err === 'not-allowed' || err === 'service-not-allowed'
        ? 'Microfonul nu e permis. Apasă ⌨️ ca să scrii.'
        : err === 'network' ? 'Vocea are nevoie de internet. Poți scrie cu ⌨️.'
        : 'Nu am auzit nimic. Apasă 🎤 și mai încearcă.');
    }
  }

  /* --- ghidul în română --- */
  function openHelp(intro) {
    if (ended || !step) return;
    helped = true;
    sheet.hidden = false;
    const q = fill(step.say);
    const qro = fill(step.ro);
    $('coach').innerHTML = `
      ${intro ? `<p><b>${esc(intro)}</b></p>` : ''}
      <p>${esc(ch.name)} te-a întrebat:<br><b>${esc(q)}</b> ${speakBtn(q, lang.tts)}<br>adică: <i>„${esc(qro)}”</i></p>
      <p>Spune-mi în română ce vrei să-i răspunzi și îți arăt cum se zice în ${esc(lang.name.toLowerCase())}.</p>`;
    $('coachOut').innerHTML = '';
    $('opts').innerHTML = visibleReplies().map((r) => replyCard(r)).join('');
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    sayAsync(`${ch.name} te-a întrebat: ${qro}`, 'ro-RO', 1);
  }
  function closeHelp() {
    sheet.hidden = true;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    readyToAnswer(Recognition ? 'Acum apasă 🎤 și spune-i' : 'Acum scrie răspunsul');
  }

  async function coach(text) {
    const out = $('coachOut');
    const res = coachLookup(text, step, data, lang);
    const talkBtn = Recognition ? `<button class="btn primary" id="sayNow">🎤 Spune-i acum lui ${esc(ch.name)}</button>` : `<button class="btn primary" id="sayNow">✍️ Scrie-i acum</button>`;
    const said = `<p class="coach-said">Ai spus: „${esc(text)}”</p>`;
    if (res.type === 'reply' || res.type === 'phrase') {
      const r = res.reply;
      out.innerHTML = `${said}
        <p>Ca să spui asta, zi așa:</p>
        <div class="coach-phrase">
          <div class="big-it">${esc(res.it)}</div>
          ${r.pron ? `<div class="pron">[${esc(r.pron)}]</div>` : ''}
          <div class="trans">= ${esc(r.ro)}</div>
          ${res.it.includes('…') && r.fill ? `<div class="note">În loc de „…” spui ${esc(r.fill)}.</div>` : ''}
          ${speakBtn(res.it.replace('…', ''), lang.tts)}
        </div>${talkBtn}`;
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      await sayAsync('Spune așa:', 'ro-RO', 1);
      await sayAsync(res.it.replace('…', ''), lang.tts, 0.75);
    } else if (res.type === 'vocab') {
      out.innerHTML = `${said}
        <p>Cuvinte care te pot ajuta:</p>
        ${res.items.map((it) => `
          <div class="word-row"><div class="word-main"><div class="word">${esc(it.word)}</div>
          ${it.pron ? `<div class="pron">[${esc(it.pron)}]</div>` : ''}<div class="trans">${esc(it.ro)}</div></div>
          ${speakBtn(it.word, lang.tts)}</div>`).join('')}
        <p class="note">Folosește-le într-una din frazele de mai jos.</p>${talkBtn}`;
    } else if (res.type === 'all') {
      out.innerHTML = `${said}<p><b>Nicio problemă!</b> Alege una din variantele de mai jos, ascult-o cu 🔊 și apoi spune-o.</p>${talkBtn}`;
    } else {
      out.innerHTML = `${said}<p>Nu am găsit exact asta în conversația de acum. Încearcă să o spui mai simplu, sau alege una din variantele de mai jos.</p>`;
    }
    const s = $('sayNow');
    if (s) s.onclick = () => {
      closeHelp();
      if (Recognition) startListening();
      else { $('typeForm').hidden = false; $('typeInput').focus(); }
    };
    $('opts').scrollIntoView({ block: 'nearest' });
    out.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /* --- sfârșitul apelului --- */
  function endCall(completed) {
    if (ended) return;
    const secs = started ? Math.round((Date.now() - started) / 1000) : 0;
    runCleanup();
    ended = true;
    const duration = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
    const solo = log.filter((l) => l.firstTry).length;
    const pct = steps.length ? Math.round((solo / steps.length) * 100) : 0;
    if (completed) saveScore(`${lang.code}/apel/${theme.id}/${level}`, pct);
    const next = Object.keys(LEVELS)[L.rank + 1];
    const msg = !completed ? 'Data viitoare mergi până la capăt 🙂' : pct === 100 ? 'Ai vorbit singur tot apelul! 🏆' : pct >= 60 ? 'Foarte bine! 💪' : 'Ai ajuns la capăt, asta contează! Mai sună o dată 🙂';
    setHeader(`${theme.icon} ${theme.name}`, back);
    app.innerHTML = `
      <div class="result">
        <div class="score">📞</div>
        <h2>Apel încheiat · ${duration}</h2>
        <p>Ai răspuns singur (din prima, fără ajutor) la <b>${solo} din ${steps.length}</b> întrebări.</p>
        <p>${msg}</p>
      </div>
      ${log.length ? `
        <p class="section-title">Ce ați vorbit</p>
        <div class="list">
          ${log.map((l) => `
            <div class="word-row talk-row">
              <div class="word-main">
                <div class="note">${esc(ch.name)}:</div>
                <div class="word">${esc(l.say)}</div>
                <div class="trans">${esc(l.ro)}</div>
                <div class="note you-said">${l.firstTry ? '✅' : '🤝'} Tu: „${esc(l.you)}”</div>
                ${l.model ? `<div class="pron">Model: ${esc(l.model.it)} = ${esc(l.model.ro)}</div>` : ''}
              </div>
              ${speakBtn(l.say, lang.tts)}
            </div>`).join('')}
        </div>
        <p class="footer-note">✅ = singur din prima · 🤝 = cu ajutor sau din a doua încercare</p>` : ''}
      <div class="stack" style="margin-top:16px">
        <button class="btn primary" id="again">📞 Sună din nou</button>
        ${completed && next ? `<a class="btn" href="#/${lang.code}/apel/${esc(theme.id)}/${next}">${LEVELS[next].icon} Încearcă nivelul ${LEVELS[next].name}</a>` : ''}
        <a class="btn" href="${back}">Altă temă</a>
      </div>`;
    $('again').onclick = () => viewCall(lang, themeId, level);
    window.scrollTo(0, 0);
  }

  /* --- butoane --- */
  $('accept').onclick = () => {
    releaseScreen = keepScreenOn();
    stopRotate = autoRotate();
    ring.stop();
    $('ring').hidden = true;
    $('ui').hidden = false;
    setMood(null);
    started = Date.now();
    clock = setInterval(() => {
      const s = Math.round((Date.now() - started) / 1000);
      $('clock').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }, 1000);
    $('clock').textContent = '00:00';
    goStep(0);
  };
  $('decline').onclick = () => { runCleanup(); go(back); };
  $('hangBtn').onclick = () => endCall(false);
  $('repeatBtn').onclick = () => { if (!busy && !listening && step) repeatSlow(false); };
  $('helpBtn').onclick = () => openHelp();
  $('sheetX').onclick = closeHelp;
  $('typeBtn').onclick = () => {
    const f = $('typeForm');
    f.hidden = !f.hidden;
    if (!f.hidden) $('typeInput').focus();
  };
  $('typeForm').onsubmit = (e) => {
    e.preventDefault();
    const v = $('typeInput').value.trim();
    if (!v || busy) return;
    $('typeInput').value = '';
    handleAnswer([v]);
  };
  if (Recognition) $('micBtn').onclick = startListening;

  $('roForm').onsubmit = (e) => {
    e.preventDefault();
    const v = $('roInput').value.trim();
    if (v) coach(v);
  };
  if (Recognition) {
    $('roMic').onclick = async () => {
      const b = $('roMic');
      if (b.classList.contains('listening')) return;
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      b.classList.add('listening');
      b.textContent = '🎤 Te ascult… vorbește în română';
      try {
        const heard = await listen('ro-RO');
        if (heard.length) { $('roInput').value = heard[0]; coach(heard[0]); }
        else $('coachOut').innerHTML = '<p>Nu am auzit nimic. Mai încearcă.</p>';
      } catch (err) {
        $('coachOut').innerHTML = `<p>${err === 'not-allowed' ? 'Microfonul nu e permis.' : 'Nu am putut asculta.'} Poți scrie mai jos, în română.</p>`;
      } finally {
        b.classList.remove('listening');
        b.textContent = '🎤 Spune-mi în română ce vrei';
      }
    };
  }

  $('rotBtn').onclick = async () => { const err = await toggleLandscape(); if (err) status.textContent = err; };
  $('camBtn').onclick = async () => {
    if (camStream) { stopCam(); return; }
    try {
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      if (ended) { stopCam(); return; }
      $('cam').srcObject = camStream;
      $('pip').classList.add('on');
    } catch {
      status.textContent = 'Camera nu e disponibilă (nu e obligatorie).';
    }
  };

  ring.start();
}
