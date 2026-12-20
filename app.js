'use strict';

/* =========================================================================
   Limbi Străine — aplicație simplă pentru începători.
   Tot conținutul (limbi, categorii, subcategorii, cuvinte) stă în data/*.json.
   Codul de mai jos doar afișează ce găsește acolo, așa că o limbă nouă
   (ex. sârbă) se adaugă fără să modifici nimic aici.
   Rute (hash): #/                       -> alegerea limbii
                #/it                     -> categorii
                #/it/vocabular           -> subcategorii
                #/it/vocabular/culori    -> cuvintele + moduri
                #/it/vocabular/culori/cartonase | test | test/fwd | test/rev
                #/it/apel[/<tema>/<nivel>] -> apel video (call.js)
                #/it/apel-ai[/suna]        -> conversație cu AI (ai-call.js)
   ========================================================================= */

const app = document.getElementById('app');
const titleEl = document.getElementById('title');
const backBtn = document.getElementById('back');

const cache = { languages: null, lang: {} };

/* ---------- utilitare ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const go = (hash) => { location.hash = hash; };

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(url + ': ' + res.status);
  return res.json();
}
async function getLanguages() {
  if (!cache.languages) cache.languages = await getJSON('data/languages.json');
  return cache.languages;
}
async function getLang(code) {
  if (!cache.lang[code]) {
    const meta = (await getLanguages()).find((l) => l.code === code);
    if (!meta) return null;
    cache.lang[code] = { ...meta, ...(await getJSON(meta.file)) };
  }
  return cache.lang[code];
}

/* ---------- progres (salvat pe telefon) ---------- */
const PROGRESS_KEY = 'limbi-progres';
function loadProgress() { try { return JSON.parse(localStorage.getItem(PROGRESS_KEY)) || {}; } catch { return {}; } }
function saveScore(key, pct) {
  const p = loadProgress();
  const prev = p[key] || { best: 0, tries: 0 };
  p[key] = { best: Math.max(prev.best, pct), tries: prev.tries + 1, last: pct };
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* ignorăm */ }
}

/* ---------- pronunție (vocea telefonului) ---------- */
let voices = [];
function refreshVoices() { if ('speechSynthesis' in window) voices = speechSynthesis.getVoices(); }
if ('speechSynthesis' in window) { refreshVoices(); speechSynthesis.onvoiceschanged = refreshVoices; }
function speak(text, lang) {
  if (!('speechSynthesis' in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const voice = voiceFor(lang); // din call.js: ține cont de vocea aleasă
  if (voice) u.voice = voice;
  u.rate = 0.85;
  speechSynthesis.speak(u);
}
// Un singur ascultător pentru toate butoanele 🔊
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-speak]');
  if (b) { e.stopPropagation(); speak(b.dataset.speak, b.dataset.lang); }
});

/* ---------- recunoaștere vocală (te ascultă pe tine) ---------- */
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

function listen(lang) {
  return new Promise((resolve, reject) => {
    const r = new Recognition();
    r.lang = lang;
    r.interimResults = false;
    r.continuous = false;
    r.maxAlternatives = 5;
    let finished = false;
    r.onresult = (e) => { finished = true; resolve([...e.results[0]].map((a) => a.transcript)); };
    r.onerror = (e) => { finished = true; reject(e.error); };
    r.onend = () => { if (!finished) resolve([]); };
    r.start();
  });
}

const normalize = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

function levenshtein(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

// Verifică dacă ce a auzit telefonul se potrivește cu cuvântul așteptat.
// Acceptă: potrivire exactă, cuvântul în interiorul frazei, cifra (ex. „5” pentru „cinque”)
// sau o diferență foarte mică (o literă) la cuvintele lungi.
function matches(heard, item) {
  const symbol = item.symbol ? normalize(item.symbol) : null;
  return [item.word, ...(item.alt || [])].some((w) => {
    const target = normalize(w);
    return heard.some((h) => {
    const n = normalize(h);
    if (!n) return false;
    if (n === target || (symbol && n === symbol)) return true;
    const tokens = n.split(' ');
    if (tokens.includes(target) || (symbol && tokens.includes(symbol))) return true;
    if (` ${n} `.includes(` ${target} `)) return true;
    // toleranță mică: ex. „sessanta” și „settanta” diferă prin 2 litere și NU trebuie confundate
    const allowed = target.length >= 6 ? 1 : 0;
    return tokens.some((t) => levenshtein(t, target) <= allowed) || levenshtein(n, target) <= allowed;
  });
  });
}

/* ---------- bucăți de interfață ---------- */
function visual(item, cls = '') {
  if (item.color) return `<span class="swatch ${cls}" style="background:${esc(item.color)}"></span>`;
  if (item.symbol) return `<span class="badge ${cls}">${esc(item.symbol)}</span>`;
  return '';
}
const speakBtn = (word, lang) => `<button class="speak" data-speak="${esc(word)}" data-lang="${esc(lang)}" aria-label="Ascultă">🔊</button>`;

function setHeader(title, backHash) {
  titleEl.textContent = title;
  document.title = title === 'Limbi Străine' ? title : `${title} · Limbi Străine`;
  backBtn.hidden = !backHash;
  backBtn.onclick = () => go(backHash);
}

/* ---------- ecrane ---------- */
async function viewHome() {
  const langs = await getLanguages();
  setHeader('Limbi Străine', null);
  app.innerHTML = `
    <p class="subtitle">Alege limba pe care vrei să o înveți.</p>
    <div class="grid">
      ${langs.map((l) => `
        <a class="tile" href="#/${esc(l.code)}">
          <span class="emoji">${esc(l.flag)}</span>
          <span class="name">${esc(l.name)}</span>
          <span class="meta">${esc(l.level || 'Începători')}</span>
        </a>`).join('')}
    </div>
    <p class="footer-note">Progresul se salvează pe acest telefon.</p>`;
}

async function viewCategories(lang) {
  setHeader(`${lang.flag} ${lang.name}`, '#/');
  app.innerHTML = `
    ${lang.call ? `
      <a class="call-banner" href="#/${lang.code}/apel">
        <span class="call-banner-icon">📹</span>
        <span><b>Apel video cu Giulia</b><br><small>Dialoguri pregătite · gratuit · 3 niveluri</small></span>
      </a>
      <a class="call-banner ai-banner" href="#/${lang.code}/apel-ai">
        <span class="call-banner-icon">🤖</span>
        <span><b>Conversație liberă cu AI</b><br><small>Vorbești despre orice · te ascultă singură · cu cheia ta Anthropic</small></span>
      </a>` : ''}
    <p class="subtitle">Sau alege o categorie.</p>
    <div class="grid">
      ${lang.categories.map((c) => {
        const n = (c.subcategories || []).length;
        return `
        <a class="tile ${n ? '' : 'disabled'}" href="#/${lang.code}/${esc(c.id)}">
          <span class="emoji">${esc(c.icon || '📘')}</span>
          <span class="name">${esc(c.name)}</span>
          <span class="meta">${n ? `${n} ${n === 1 ? 'lecție' : 'lecții'}` : 'în curând'}</span>
        </a>`;
      }).join('')}
    </div>`;
}

async function viewSubcategories(lang, cat) {
  setHeader(cat.name, `#/${lang.code}`);
  const progress = loadProgress();
  app.innerHTML = `
    <p class="subtitle">${esc(cat.description || 'Alege o lecție.')}</p>
    <div class="grid">
      ${cat.subcategories.map((s) => {
        const p = progress[`${lang.code}/${cat.id}/${s.id}`];
        return `
        <a class="tile" href="#/${lang.code}/${esc(cat.id)}/${esc(s.id)}">
          <span class="emoji">${esc(s.icon || '📝')}</span>
          <span class="name">${esc(s.name)}</span>
          <span class="meta">${s.items.length} cuvinte${p ? ` · record ${p.best}%` : ''}</span>
          <span class="bar"><span style="width:${p ? p.best : 0}%"></span></span>
        </a>`;
      }).join('')}
    </div>`;
}

function viewLesson(lang, cat, sub) {
  const base = `#/${lang.code}/${cat.id}/${sub.id}`;
  setHeader(sub.name, `#/${lang.code}/${cat.id}`);
  app.innerHTML = `
    <div class="modes">
      <a class="mode-btn" href="${base}/cartonase"><span class="emoji">🃏</span>Cartonașe</a>
      <a class="mode-btn" href="${base}/test"><span class="emoji">✅</span>Test</a>
      <a class="mode-btn" href="${base}/vorbeste"><span class="emoji">🎤</span>Vorbește</a>
      <button class="mode-btn" id="playAll"><span class="emoji">▶️</span>Ascultă tot</button>
    </div>
    ${sub.description ? `<p class="subtitle">${esc(sub.description)}</p>` : ''}
    <div class="list">
      ${sub.items.map((it) => `
        <div class="word-row">
          ${visual(it)}
          <div class="word-main">
            <div class="word">${esc(it.word)}</div>
            ${it.pron ? `<div class="pron">[${esc(it.pron)}]</div>` : ''}
            <div class="trans">${esc(it.ro)}</div>
            ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}
          </div>
          ${speakBtn(it.word, lang.tts)}
        </div>`).join('')}
    </div>`;

  document.getElementById('playAll').onclick = () => {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    sub.items.forEach((it) => {
      const u = new SpeechSynthesisUtterance(it.word);
      u.lang = lang.tts; u.rate = 0.85;
      const v = voices.find((x) => x.lang.toLowerCase().startsWith(lang.tts.slice(0, 2).toLowerCase()));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    });
  };
}

const CARDS_HELP_KEY = 'limbi-cartonase-ajutor-vazut';
const CARDS_DIR_KEY = 'limbi-cartonase-directie';

function viewFlashcards(lang, cat, sub) {
  const back = `#/${lang.code}/${cat.id}/${sub.id}`;
  setHeader(`${sub.name} · Cartonașe`, back);
  const lname = lang.name.toLowerCase();
  let fromRo = localStorage.getItem(CARDS_DIR_KEY) === 'ro';
  let queue = shuffle(sub.items);
  let known = 0;
  let again = 0;
  const total = queue.length;

  // Prima dată arătăm pe scurt cum se joacă
  function intro() {
    app.innerHTML = `
      <div class="howto">
        <h2>🃏 Cum merg cartonașele</h2>
        <ol>
          <li>Vezi un cuvânt (și îl auzi). <b>Gândește-te</b> ce înseamnă.</li>
          <li>Apasă <b>„Arată răspunsul”</b>.</li>
          <li>Spune sincer: <b>l-ai știut?</b><br>
            <span class="good-txt">✓ L-am știut</span> → cartonașul iese din teanc.<br>
            <span class="bad-txt">✗ Nu l-am știut</span> → îl mai vezi o dată, puțin mai târziu.</li>
        </ol>
        <p class="note">Nu primești note, e doar pentru tine. Se termină când ai „știut” toate cuvintele.</p>
      </div>
      <p class="section-title">Ce vrei să vezi pe cartonaș?</p>
      <div class="stack">
        <button class="btn ${fromRo ? '' : 'primary'}" data-dir="it">${esc(lang.flag)} Cuvântul în ${esc(lname)} → ghicesc ce înseamnă</button>
        <button class="btn ${fromRo ? 'primary' : ''}" data-dir="ro">🇷🇴 Cuvântul în română → îmi amintesc cum e în ${esc(lname)}</button>
      </div>`;
    app.querySelectorAll('[data-dir]').forEach((b) => {
      b.onclick = () => {
        fromRo = b.dataset.dir === 'ro';
        localStorage.setItem(CARDS_DIR_KEY, fromRo ? 'ro' : 'it');
        localStorage.setItem(CARDS_HELP_KEY, '1');
        render();
      };
    });
  }

  function render() {
    if (!queue.length) {
      app.innerHTML = `
        <div class="result">
          <div class="score">🎉</div>
          <h2>Gata! Ai știut toate cele ${total} cuvinte.</h2>
          <p>${again ? `Ai avut nevoie de ${again} ${again === 1 ? 'repetare' : 'repetări'} pe drum — e normal.` : 'Fără nicio greșeală! 🏆'}</p>
          <div class="stack">
            <button class="btn primary" id="again">Încă o dată</button>
            <a class="btn" href="${back}/test">Fă testul</a>
            <a class="btn" href="${back}">Înapoi la lecție</a>
          </div>
        </div>`;
      document.getElementById('again').onclick = () => { queue = shuffle(sub.items); known = 0; again = 0; render(); };
      return;
    }
    const it = queue[0];
    const front = fromRo
      ? `<div class="note">Cum se spune în ${esc(lname)}?</div>
         ${visual(it)}
         <div class="big">${esc(it.ro)}</div>`
      : `<div class="note">Ce înseamnă?</div>
         <div class="big">${esc(it.word)}</div>
         ${speakBtn(it.word, lang.tts)}`;
    app.innerHTML = `
      <div class="counter"><span>✓ Știute: ${known} / ${total}</span><span><button class="link-btn" id="how">❔ Cum merge</button></span></div>
      <div class="bar" style="margin-bottom:12px"><span style="width:${Math.round((known / total) * 100)}%"></span></div>
      <div class="flashcard" id="card">
        <div class="inner">
          <div class="face front">${front}</div>
          <div class="face back">
            ${visual(it)}
            <div class="big">${esc(fromRo ? it.word : it.ro)}</div>
            ${fromRo ? '' : `<div class="word">${esc(it.word)}</div>`}
            ${it.pron ? `<div class="pron">[${esc(it.pron)}]</div>` : ''}
            ${fromRo ? `<div class="trans">= ${esc(it.ro)}</div>` : ''}
            ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}
            ${speakBtn(it.word, lang.tts)}
          </div>
        </div>
      </div>
      <div class="step-hint" id="hint">Pasul 1: gândește-te la răspuns, apoi apasă butonul</div>
      <div id="actions">
        <button class="btn primary big-btn" id="show">👁 Arată răspunsul</button>
      </div>`;
    const card = document.getElementById('card');
    const reveal = () => {
      if (card.classList.contains('flipped')) return;
      card.classList.add('flipped');
      if (fromRo) speak(it.word, lang.tts);
      document.getElementById('hint').textContent = 'Pasul 2: ai știut răspunsul?';
      document.getElementById('actions').innerHTML = `
        <div class="row">
          <button class="btn bad big-btn" id="no">✗ Nu l-am știut</button>
          <button class="btn good big-btn" id="yes">✓ L-am știut</button>
        </div>`;
      document.getElementById('yes').onclick = () => { queue.shift(); known++; render(); };
      document.getElementById('no').onclick = () => {
        // îl punem înapoi, ceva mai încolo, ca să-l mai vezi o dată
        const item = queue.shift();
        queue.splice(Math.min(queue.length, 3), 0, item);
        again++;
        render();
      };
    };
    card.onclick = (e) => { if (!e.target.closest('[data-speak]')) reveal(); };
    document.getElementById('show').onclick = reveal;
    document.getElementById('how').onclick = intro;
    if (!fromRo) speak(it.word, lang.tts);
  }

  if (localStorage.getItem(CARDS_HELP_KEY)) render(); else intro();
}

function viewTestChoice(lang, cat, sub) {
  const back = `#/${lang.code}/${cat.id}/${sub.id}`;
  setHeader(`${sub.name} · Test`, back);
  const lname = esc(lang.name.toLowerCase());
  app.innerHTML = `
    <p class="subtitle">Fără variante de răspuns: scrii sau spui tu cuvântul, iar aplicația te verifică.</p>
    <div class="stack">
      <a class="btn primary" href="${back}/test/scrie">✍️🎤 Vezi în română → scrie sau spune în ${lname}</a>
      <a class="btn" href="${back}/test/dictare">👂 Ascultă în ${lname} → scrie ce ai auzit</a>
    </div>
    <p class="footer-note">Accentele (à, è, ù…) nu sunt obligatorii când scrii.</p>`;
}

// Verifică un răspuns scris: 'ok', 'almost' (o literă greșită) sau 'bad'
function checkTyped(input, item) {
  const n = normalize(input);
  if (!n) return 'empty';
  const targets = [item.word, ...(item.alt || [])].map(normalize);
  if (targets.some((t) => n === t || ` ${n} `.includes(` ${t} `))) return 'ok';
  if (targets.some((t) => levenshtein(n, t) <= (t.length >= 5 ? 1 : 0))) return 'almost';
  return 'bad';
}

function viewTest(lang, cat, sub, kind) {
  const back = `#/${lang.code}/${cat.id}/${sub.id}`;
  const key = `${lang.code}/${cat.id}/${sub.id}`;
  setHeader(`${sub.name} · Test`, `${back}/test`);
  const dictation = kind === 'dictare';
  const canSpeak = !!Recognition && !dictation;
  const lname = esc(lang.name.toLowerCase());

  const questions = shuffle(sub.items).slice(0, Math.min(10, sub.items.length));
  let i = 0;
  let score = 0;
  const mistakes = [];

  function render() {
    if (i >= questions.length) {
      const pct = Math.round((score / questions.length) * 100);
      saveScore(key, pct);
      const msg = pct === 100 ? 'Perfect! 🏆' : pct >= 70 ? 'Foarte bine! 💪' : 'Mai exersează puțin 🙂';
      app.innerHTML = `
        <div class="result">
          <div class="score">${score} / ${questions.length}</div>
          <h2>${msg}</h2>
          ${mistakes.length ? `
            <p class="section-title">De repetat</p>
            <div class="list" style="text-align:left;margin-bottom:16px">
              ${mistakes.map((it) => `
                <div class="word-row">
                  <div class="word-main">
                    <div class="word">${esc(it.word)}</div>
                    ${it.pron ? `<div class="pron">[${esc(it.pron)}]</div>` : ''}
                    <div class="trans">${esc(it.ro)}</div>
                  </div>
                  ${speakBtn(it.word, lang.tts)}
                </div>`).join('')}
            </div>` : ''}
          <div class="stack">
            <button class="btn primary" id="again">Încă un test</button>
            <a class="btn" href="${back}/cartonase">Exersează cu cartonașe</a>
            <a class="btn" href="${back}">Înapoi la lecție</a>
          </div>
        </div>`;
      document.getElementById('again').onclick = () => viewTest(lang, cat, sub, kind);
      return;
    }

    const it = questions[i];
    let answered = false;
    app.innerHTML = `
      <div class="counter"><span>Întrebarea ${i + 1} / ${questions.length}</span><span>Corecte: ${score}</span></div>
      <div class="question">
        ${dictation ? `
          <div class="note">Ascultă și scrie cuvântul în ${lname}</div>
          <button class="speak big-speak" data-speak="${esc(it.word)}" data-lang="${esc(lang.tts)}" aria-label="Ascultă din nou">🔊</button>`
        : `
          <div class="note">Cum se spune în ${lname}?</div>
          <div class="big">${esc(it.ro)}</div>`}
      </div>
      <form class="answer" id="form" autocomplete="off">
        <input id="answer" type="text" lang="${esc(lang.tts)}" placeholder="Scrie aici…"
          autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done">
        ${canSpeak ? '<button type="button" class="mic small" id="mic" aria-label="Spune răspunsul">🎤</button>' : ''}
      </form>
      <div class="mic-label" id="micLabel">${canSpeak ? 'Scrie răspunsul sau apasă 🎤 și spune-l' : 'Scrie răspunsul și apasă Verifică'}</div>
      <div class="feedback" id="feedback"></div>
      <div class="row">
        <button class="btn" id="giveup">Nu știu</button>
        <button class="btn primary" id="check">Verifică</button>
        <button class="btn primary" id="next" hidden>Mai departe →</button>
      </div>`;

    const input = document.getElementById('answer');
    const fb = document.getElementById('feedback');
    const correctInfo = () => `<b>${esc(it.word)}</b>${it.pron ? ` [${esc(it.pron)}]` : ''} = ${esc(it.ro)}`;

    function finish(result, heardText) {
      if (answered) return;
      answered = true;
      input.disabled = true;
      const shown = heardText != null ? `Am auzit: „${esc(heardText)}”. ` : '';
      if (result === 'ok') {
        score++;
        fb.className = 'feedback ok';
        const typed = input.value.trim().toLowerCase();
        const exact = heardText != null || typed === it.word.toLowerCase() || (it.alt || []).some((a) => a.toLowerCase() === typed);
        fb.innerHTML = `✓ Corect! ${shown}${exact ? '' : `<br>Se scrie: <b>${esc(it.word)}</b>`}${dictation ? `<br>= ${esc(it.ro)}` : ''}`;
      } else if (result === 'almost') {
        fb.className = 'feedback almost';
        fb.innerHTML = `Aproape! ${shown}<br>Corect: ${correctInfo()}`;
        mistakes.push(it);
      } else {
        fb.className = 'feedback bad';
        fb.innerHTML = `${result === 'giveup' ? '' : '✗ Greșit. '}${shown}<br>Corect: ${correctInfo()}`;
        mistakes.push(it);
      }
      speak(it.word, lang.tts);
      document.getElementById('check').hidden = true;
      document.getElementById('giveup').hidden = true;
      const mic = document.getElementById('mic');
      if (mic) mic.disabled = true;
      document.getElementById('micLabel').textContent = '';
      const next = document.getElementById('next');
      next.hidden = false;
      next.focus();
    }

    function submit() {
      if (answered) { i++; render(); return; }
      const r = checkTyped(input.value, it);
      if (r === 'empty') { input.focus(); return; }
      finish(r);
    }

    document.getElementById('form').onsubmit = (e) => { e.preventDefault(); submit(); };
    document.getElementById('check').onclick = submit;
    document.getElementById('giveup').onclick = () => finish('giveup');
    document.getElementById('next').onclick = () => { i++; render(); };

    const mic = document.getElementById('mic');
    if (mic) {
      const label = document.getElementById('micLabel');
      mic.onclick = async () => {
        if (answered || mic.classList.contains('listening')) return;
        if ('speechSynthesis' in window) speechSynthesis.cancel();
        mic.classList.add('listening');
        label.textContent = 'Te ascult…';
        try {
          const heard = await listen(lang.tts);
          if (!heard.length) { label.textContent = 'Nu am auzit nimic. Mai încearcă.'; return; }
          input.value = heard[0];
          finish(matches(heard, it) ? 'ok' : 'bad', heard[0]);
        } catch (err) {
          label.textContent = err === 'not-allowed' || err === 'service-not-allowed'
            ? 'Microfonul nu e permis. Poți scrie răspunsul.'
            : err === 'no-speech' ? 'Nu am auzit nimic. Mai încearcă.'
            : err === 'network' ? 'Vocea are nevoie de internet. Poți scrie răspunsul.'
            : 'Nu am putut asculta. Mai încearcă sau scrie.';
        } finally {
          mic.classList.remove('listening');
        }
      };
    }

    if (dictation) speak(it.word, lang.tts);
    else input.focus();
  }
  render();
}

function viewSpeakChoice(lang, cat, sub) {
  const back = `#/${lang.code}/${cat.id}/${sub.id}`;
  setHeader(`${sub.name} · Vorbește`, back);
  app.innerHTML = Recognition ? `
    <p class="subtitle">Aplicația te ascultă și îți spune dacă ai pronunțat corect.</p>
    <div class="stack">
      <a class="btn primary" href="${back}/vorbeste/citeste">🗣️ Citește cuvântul cu voce tare</a>
      <a class="btn" href="${back}/vorbeste/traduce">🧠 Spune-l în ${esc(lang.name.toLowerCase())} (vezi doar româna)</a>
    </div>
    <p class="footer-note">Prima dată telefonul îți cere voie să folosească microfonul – apasă „Permite”.<br>Recunoașterea vocală are nevoie de internet.</p>`
    : `<div class="empty">Acest browser nu poate asculta vocea.<br>Deschide aplicația în <b>Google Chrome</b> pe Android.</div>`;
}

function viewSpeak(lang, cat, sub, kind) {
  const back = `#/${lang.code}/${cat.id}/${sub.id}`;
  const key = `${lang.code}/${cat.id}/${sub.id}/vorbire`;
  setHeader(`${sub.name} · Vorbește`, `${back}/vorbeste`);
  if (!Recognition) return viewSpeakChoice(lang, cat, sub);
  const readMode = kind !== 'traduce';
  const words = shuffle(sub.items).slice(0, Math.min(10, sub.items.length));
  let i = 0;
  let score = 0;

  function render() {
    if (i >= words.length) {
      const pct = Math.round((score / words.length) * 100);
      saveScore(key, pct);
      app.innerHTML = `
        <div class="result">
          <div class="score">${score} / ${words.length}</div>
          <h2>${pct === 100 ? 'Pronunție perfectă! 🏆' : pct >= 70 ? 'Foarte bine! 💪' : 'Mai exersează puțin 🙂'}</h2>
          <div class="stack">
            <button class="btn primary" id="again">Încă o rundă</button>
            <a class="btn" href="${back}">Înapoi la lecție</a>
          </div>
        </div>`;
      document.getElementById('again').onclick = () => viewSpeak(lang, cat, sub, kind);
      return;
    }
    const it = words[i];
    let tries = 0;
    let solved = false;
    app.innerHTML = `
      <div class="counter"><span>Cuvântul ${i + 1} / ${words.length}</span><span id="score">Corecte: ${score}</span></div>
      <div class="question">
        ${readMode ? `
          <div class="big">${esc(it.word)}</div>
          ${it.pron ? `<div class="pron">[${esc(it.pron)}]</div>` : ''}
          <div class="trans">${esc(it.ro)}</div>
          ${speakBtn(it.word, lang.tts)}`
        : `
          <div class="note">Cum se spune în ${esc(lang.name.toLowerCase())}?</div>
          <div class="big">${esc(it.ro)}</div>`}
      </div>
      <button class="mic" id="mic" aria-label="Vorbește">🎤</button>
      <div class="mic-label" id="micLabel">Apasă și spune cuvântul</div>
      <div class="feedback" id="feedback"></div>
      <div class="row">
        <button class="btn" id="skip">Sari peste</button>
        <button class="btn primary" id="next" hidden>Mai departe →</button>
      </div>`;

    const mic = document.getElementById('mic');
    const label = document.getElementById('micLabel');
    const fb = document.getElementById('feedback');
    const next = () => { i++; render(); };
    document.getElementById('skip').onclick = next;
    document.getElementById('next').onclick = next;

    mic.onclick = async () => {
      if (mic.classList.contains('listening')) return;
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      mic.classList.add('listening');
      label.textContent = 'Te ascult…';
      fb.className = 'feedback';
      fb.innerHTML = '';
      try {
        const heard = await listen(lang.tts);
        tries++;
        if (!heard.length) {
          fb.innerHTML = 'Nu am auzit nimic. Mai încearcă, puțin mai tare.';
        } else if (matches(heard, it)) {
          if (!solved && tries === 1) score++;
          solved = true;
          document.getElementById('score').textContent = `Corecte: ${score}`;
          fb.className = 'feedback ok';
          fb.innerHTML = `✓ Corect! Am auzit: „${esc(heard[0])}”${tries > 1 ? '<br><small>(punctul se dă doar din prima încercare)</small>' : ''}`;
          document.getElementById('next').hidden = false;
          document.getElementById('skip').hidden = true;
        } else {
          fb.className = 'feedback bad';
          fb.innerHTML = `✗ Am auzit: „${esc(heard[0])}”.<br>Corect este <b>${esc(it.word)}</b>${it.pron ? ` [${esc(it.pron)}]` : ''}. Ascultă și mai încearcă.`;
          speak(it.word, lang.tts);
        }
      } catch (err) {
        fb.className = 'feedback bad';
        fb.innerHTML = err === 'not-allowed' || err === 'service-not-allowed'
          ? 'Aplicația nu are voie să folosească microfonul. Permite accesul din setările browserului.'
          : err === 'no-speech' ? 'Nu am auzit nimic. Mai încearcă.'
          : err === 'network' ? 'Recunoașterea vocală are nevoie de internet.'
          : `Nu am putut asculta (${esc(err)}). Mai încearcă.`;
      } finally {
        mic.classList.remove('listening');
        label.textContent = solved ? 'Poți repeta, sau mergi mai departe' : 'Apasă și spune cuvântul';
      }
    };
    if (readMode) speak(it.word, lang.tts);
  }
  render();
}

function viewError(msg) {
  setHeader('Limbi Străine', '#/');
  app.innerHTML = `<div class="empty">${esc(msg)}</div>`;
}

/* ---------- router ---------- */
async function router() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  runCleanup();
  const [code, catId, subId, mode, dir] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  try {
    if (!code) return await viewHome();
    const lang = await getLang(code);
    if (!lang) return viewError('Limba nu a fost găsită.');
    if (!catId) return await viewCategories(lang);
    if (catId === 'apel-ai') return subId ? await viewAiCall(lang) : await viewAiSetup(lang);
    if (catId === 'apel') return subId ? await viewCall(lang, subId, mode) : await viewCallSetup(lang);
    const cat = lang.categories.find((c) => c.id === catId);
    if (!cat) return viewError('Categoria nu a fost găsită.');
    if (!subId) return await viewSubcategories(lang, cat);
    const sub = (cat.subcategories || []).find((s) => s.id === subId);
    if (!sub) return viewError('Lecția nu a fost găsită.');
    if (mode === 'cartonase') return viewFlashcards(lang, cat, sub);
    if (mode === 'test') return dir ? viewTest(lang, cat, sub, dir) : viewTestChoice(lang, cat, sub);
    if (mode === 'vorbeste') return dir ? viewSpeak(lang, cat, sub, dir) : viewSpeakChoice(lang, cat, sub);
    return viewLesson(lang, cat, sub);
  } catch (err) {
    console.error(err);
    viewError('Nu am putut încărca datele. Verifică conexiunea la internet și încearcă din nou.');
  } finally {
    window.scrollTo(0, 0);
  }
}

window.addEventListener('hashchange', router);
router();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
