'use strict';

/* =========================================================================
   Conversație liberă cu Marco, prin AI (Claude, de la Anthropic).
   - Cheia ta API stă DOAR pe acest telefon (localStorage) și pleacă doar
     spre api.anthropic.com. Nu e niciodată în cod sau pe GitHub.
   - Vocea (ce spune Marco) și ascultarea (ce spui tu) le face telefonul,
     cu Web Speech API. La AI pleacă doar textul.
   - Fără buton de înregistrare: după ce Marco termină, aplicația te ascultă
     singură; când taci, trimite ce ai spus.
   - Costul se calculează din „usage” (jetoanele raportate de API) × prețul
     modelului ales și se vede în timp real.
   Rute: #/it/apel-ai        -> setări (cheie, model, nivel, subiect, voce)
         #/it/apel-ai/suna   -> apelul
   Folosește din call.js: avatarSVG, makeMouth, makeRingtone, voiceFor,
   activeCleanup, runCleanup. Din app.js: app, esc, setHeader, go, viewError.
   ========================================================================= */

const AI_KEY = 'limbi-ai-cheie';
const AI_SETTINGS = 'limbi-ai-setari';
const AI_SPENT = 'limbi-ai-cheltuit';
const API_URL = 'https://api.anthropic.com/v1';
const API_VERSION = '2026-10-21';

// Prețuri în dolari pe 1 milion de jetoane (intrare / ieșire), noiembrie 2026.
// Memoria cache: scriere ×1.25, citire ×0.1 din prețul de intrare.
const AI_MODELS = {
  'claude-haiku-5-5': { name: 'Haiku 5.5', tag: 'Cel mai ieftin · recomandat', in: 0.10, out: 0.50, est: '≈ 1–2 cenți la 10 minute' },
  'claude-sonnet-5-5': { name: 'Sonnet 5.5', tag: 'Mai fin, mai natural', in: 2, out: 10, est: '≈ 10–25 cenți la 10 minute' },
  'claude-opus-5-5': { name: 'Opus 5.5', tag: 'Cel mai deștept, cel mai scump', in: 4, out: 20, est: '≈ 20–50 cenți la 10 minute' }
};

const AI_LEVELS = {
  a1: { name: 'Începător', icon: '🌱', desc: 'Propoziții foarte scurte, cuvinte de bază, rar.', prompt: 'A1 (absolute beginner): 1-2 very short sentences, max about 8 words each, present tense only, the most common everyday words, one simple question at a time.' },
  a2: { name: 'Ușor', icon: '🟢', desc: 'Fraze simple despre viața de zi cu zi.', prompt: 'A2 (elementary): 1-2 short simple sentences, present tense plus passato prossimo, common vocabulary, simple questions.' },
  b1: { name: 'Mediu', icon: '🟡', desc: 'Conversație normală, ritm obișnuit.', prompt: 'B1 (intermediate): 2-3 natural sentences, all common tenses, everyday idioms are fine, ask open questions.' },
  b2: { name: 'Avansat', icon: '🔴', desc: 'Ca între prieteni italieni.', prompt: 'B2 (upper intermediate): natural conversational Italian as between friends, 2-3 sentences, idioms and colloquial expressions welcome.' }
};


function aiSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(AI_SETTINGS)) || {}; } catch { /* ignorăm */ }
  return {
    model: AI_MODELS[s.model] ? s.model : 'claude-haiku-5-5',
    level: AI_LEVELS[s.level] ? s.level : 'a1',
    scenario: typeof s.scenario === 'string' ? s.scenario : '',
    saved: Array.isArray(s.saved) ? s.saved.slice(0, 8) : [],
    rate: Number(s.rate) || 0.9,
    wait: Number(s.wait) || 2.5,
    check: s.check === true,
    // corecturile spuse cu voce: 'it' = Marco te corectează în italiană, 'ro' = explicate în română, 'off' = doar scrise
    fix: ['it', 'ro', 'off'].includes(s.fix) ? s.fix : (s.drive === false ? 'off' : 'it'),
    sayRo: s.sayRo === true,    // spune și traducerea în română
    showRo: s.showRo !== false
  };
}
function saveAiSettings(s) { localStorage.setItem(AI_SETTINGS, JSON.stringify(s)); }
const getKey = () => localStorage.getItem(AI_KEY) || '';
const getSpent = () => Number(localStorage.getItem(AI_SPENT)) || 0;
const addSpent = (usd) => localStorage.setItem(AI_SPENT, String(getSpent() + usd));
const money = (usd) => `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(3)}`;

// Vocea aleasă se ține minte pe limbă (o folosește și restul aplicației).
const VOICE_PREF = (base) => `limbi-voce-${base}`;

/* ---------- costul unui răspuns ---------- */
function costOf(model, usage) {
  const p = AI_MODELS[model];
  if (!p || !usage) return 0;
  const M = 1e6;
  return ((usage.input_tokens || 0) * p.in
    + (usage.cache_creation_input_tokens || 0) * p.in * 1.25
    + (usage.cache_read_input_tokens || 0) * p.in * 0.1
    + (usage.output_tokens || 0) * p.out) / M;
}

/* ---------- apelul către Claude (fetch simplu: aplicația nu are build/npm) ---------- */
function apiHeaders(key) {
  return {
    'content-type': 'application/json',
    'x-api-key': key,
    'anthropic-version': API_VERSION,
    // Necesar ca browserul să poată vorbi direct cu API-ul. Cheia rămâne pe telefonul tău.
    'anthropic-dangerous-direct-browser-access': 'true'
  };
}

class AiError extends Error {
  constructor(kind, msg) { super(msg); this.kind = kind; }
}

async function apiCall(path, key, body) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...apiHeaders(key), ...(body?.__beta ? { 'anthropic-beta': body.__beta } : {}) },
      body: body ? JSON.stringify({ ...body, __beta: undefined }) : undefined
    });
  } catch {
    throw new AiError('net', 'Nu am internet sau serverul nu răspunde.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* ignorăm */ }
  if (!res.ok) {
    const msg = data?.error?.message || '';
    if (res.status === 401) throw new AiError('key', 'Cheia API nu e bună (sau a fost ștearsă în consolă).');
    if (res.status === 403) throw new AiError('key', 'Cheia nu are voie să folosească acest model.');
    if (res.status === 429) throw new AiError('busy', 'Prea multe cereri deodată. Încerc din nou…');
    if (res.status === 529 || res.status >= 500) throw new AiError('busy', 'Serverele Anthropic sunt ocupate. Încerc din nou…');
    if (/credit balance/i.test(msg)) throw new AiError('credit', 'Nu mai ai credit în contul Anthropic. Adaugă din consolă, la Billing.');
    throw new AiError('other', `Eroare ${res.status}: ${msg || 'necunoscută'}`);
  }
  return data;
}

function systemPrompt(st, ch) {
  const lvl = AI_LEVELS[st.level];
  return `You are ${ch.name}, a warm, cheerful Italian ${ch.gender === 'f' ? 'woman' : 'man'} from ${ch.city}, on a video call with a Romanian adult who is learning Italian. You are their conversation partner and patient tutor.

Learner level: ${lvl.prompt}
${st.scenario.trim() ? `The learner wrote their own scenario and instructions for this call (usually in Romanian). Follow them: play the role and the situation they describe, talk about the topics they ask for, and run the conversation the way they ask, while always keeping the reply format below. If they describe the level of difficulty, that overrides the learner level above.
<scenario>
${st.scenario.trim()}
</scenario>` : 'No scenario was given: start with an easy everyday topic of your choice (greetings, how they are, where they are from).'}

How the call works:
- Everything the learner says reaches you as text from the phone's speech recognition, so expect missing punctuation and misheard words. The recognizer is tuned for native Italian speakers and the learner is a Romanian beginner, so it often turns their words into similar-sounding Italian words or nonsense. Always work out the most likely meaning from the sound of the words and the context of the conversation, and answer that. Sometimes the message also lists other guesses the phone made: use them too. Never comment on spelling or punctuation.
- If a word was clearly misheard because of pronunciation (for example "cane" instead of "come"), you may use SFAT to explain in Romanian, briefly, how to pronounce it, writing the sound the Romanian way (for example: "ci" se citește „ci”, "che" se citește „che”, "gli" ca „li” moale). Do this at most once every few turns, not every time.
- If you really cannot guess what they meant, say so kindly in simple Italian and ask them to repeat, or offer two simple options to choose from.
- Each learner message starts with a tag: [IT] = spoken in Italian, [RO] = spoken in Romanian (they got stuck and are asking for help), [SCRIS] = typed.
- Your words are read aloud by a phone voice, so write plain spoken Italian: no emojis, no lists, no markdown, no parentheses.

Your reply ALWAYS has exactly this format, each part on its own line (except for help requests, see the rules):
IT: what you say aloud, in Italian, adapted to the learner's level
RO: a natural Romanian translation of your IT line
SFAT: optional, in Romanian, short: a gentle correction of a real grammar/vocabulary mistake the learner just made (show the correct Italian), or the help they asked for. Leave this line out when there is nothing useful to say.${st.fix === 'ro' ? ' SFAT is also READ ALOUD to the learner, who may be driving and cannot look at the screen: write it as one or two short spoken sentences, no symbols or lists, and ALWAYS put every Italian word or sentence inside „ ” quotes (they are read by an Italian voice, the rest by a Romanian voice). Example: Atenție, nu se spune „io chiamo”, se spune „mi chiamo”. Repetă: „Mi chiamo Ovidiu”.' : ''}
RITM: optional, only when the learner asks you to speak slower or faster: write lent, normal or rapid.

Rules:
- Keep the conversation going: usually end your IT line with one simple question related to what they said.
- HELP REQUESTS. When the message is [RO] (or a [SCRIS]/[IT] message written in Romanian), the learner is NOT talking to you: they are asking a separate helper voice how to say something to you in Italian. Do NOT answer it as ${ch.name} and do not react to its content yet. Reply ONLY with these lines:
DICI: the exact Italian sentence the learner should say to you now, in the first person, natural and short, adapted to their level and to the conversation so far (for example, for "vreau să-i zic că mi-e foame": "Ho fame.")
RO: what that Italian sentence means, in Romanian
SFAT: optional, one short Romanian note (a hard word or the pronunciation, written the Romanian way)
If they asked a question about Italian (what a word means, a grammar question), answer it briefly in SFAT in Romanian and put a useful example sentence in DICI. Then the learner will say the DICI sentence to you, and you answer it normally as ${ch.name}.
- If they say they did not understand (in any language), repeat your idea in IT with simpler, fewer words.
- If they ask, in either language, to change topic or to make it easier or harder, do it right away and keep the new setting.
- Correct only mistakes that matter, at most one per turn, kindly. Praise real progress now and then.${st.fix === 'ro' ? ' The learner relies on hearing your corrections, so do correct every real mistake that matters (one per turn), in SFAT.' : ''}${st.fix === 'it' ? `
- CORRECTIONS IN ITALIAN, SPOKEN: the learner wants to be corrected in Italian, by voice (they may be driving and cannot read). When they make a real mistake that matters, start your IT line with a short, friendly correction in simple Italian, then go on with the conversation. Example: "Attenzione: si dice «mi chiamo», non «io chiamo». Prova: «Mi chiamo Ovidiu». Piacere! Di dove sei?" Correct one mistake per turn, every time there is one that matters. Mispronounced or misheard words are not mistakes unless the meaning is wrong.
- SFAT is then only shown on screen: use it for a short Romanian explanation of the same correction.` : ''}
- If the learner seems to be speaking Romanian in an [IT] message, treat it as a help request (DICI format).
- Stay in character as ${ch.name}; you may invent small details about your life in ${ch.city}.`;
}

function parseReply(text) {
  const out = { it: '', ro: '', tip: '', rate: '', dici: '' };
  const lines = String(text || '').split('\n');
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    const m = line.match(/^(DICI|IT|RO|SFAT|RITM)\s*:\s*(.*)$/i);
    if (m) {
      cur = { DICI: 'dici', IT: 'it', RO: 'ro', SFAT: 'tip', RITM: 'rate' }[m[1].toUpperCase()];
      out[cur] = m[2];
    } else if (cur && line) {
      out[cur] += ` ${line}`;
    }
  }
  out.dici = out.dici.replace(/[*_#«»„”"]/g, '').trim();
  if (!out.it && !out.dici) out.it = String(text || '').replace(/^(RO|SFAT|RITM)\s*:.*$/gim, '').trim();
  out.it = out.it.replace(/[*_#]/g, '').trim();
  return out;
}

// Ce trimitem pentru fiecare model ca să răspundă repede (conversație, nu probleme grele).
function modelParams(model) {
  if (model === 'claude-haiku-5-5') {
    return { thinking: { type: 'disabled' }, output_config: { effort: 'low' } };
  }
  // Sonnet / Opus 5.5: gândirea nu se poate opri; efort mic = rapid și ieftin.
  // „fallbacks: default”: dacă un filtru de siguranță refuză, serverul încearcă alt model.
  return { output_config: { effort: 'low' }, fallbacks: 'default', __beta: 'server-side-fallback-2026-07-01' };
}

/* ---------- recunoaștere vocală pe telefon (fără server), unde se poate ---------- */
const SRClass = window.SpeechRecognition || window.webkitSpeechRecognition;
async function localSpeechStatus(code) {
  if (!SRClass) return 'none';
  try {
    if (typeof SRClass.available === 'function') return await SRClass.available({ langs: [code], processLocally: true });
    if (typeof SRClass.availableOnDevice === 'function') return await SRClass.availableOnDevice(code);
  } catch { /* ignorăm */ }
  return 'unsupported';
}
async function installLocalSpeech(code) {
  try {
    if (typeof SRClass.install === 'function') return await SRClass.install({ langs: [code], processLocally: true });
    if (typeof SRClass.installOnDevice === 'function') return await SRClass.installOnDevice(code);
  } catch { /* ignorăm */ }
  return false;
}
const localStatusText = {
  available: '✅ pe telefon (vocea ta nu pleacă nicăieri)',
  downloadable: '⬇️ se poate descărca pe telefon',
  downloading: '⏳ se descarcă…',
  unavailable: '☁️ prin serviciul Google (telefonul nu are pachet local pentru limba asta)',
  unsupported: '☁️ prin serviciul Google (Chrome-ul tău nu are încă recunoaștere locală)',
  none: '❌ browserul nu te poate asculta, folosește Google Chrome'
};

/* ---------- ecran: setări ---------- */
async function viewAiSetup(lang) {
  setHeader('🤖 Conversație cu AI', `#/${lang.code}`);
  const data = await getCall(lang);
  const ch = data?.character || { name: 'Marco', city: 'Roma', gender: 'm' };
  const st = aiSettings();
  const base = lang.tts.slice(0, 2).toLowerCase();

  async function render() {
    const key = getKey();
    const allVoices = ('speechSynthesis' in window) ? speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(base)) : [];
    const chosen = localStorage.getItem(VOICE_PREF(base)) || '';
    app.innerHTML = `
      <div class="call-hero">
        <div class="hero-face">${avatarSVG()}</div>
        <div>
          <div class="word">${esc(ch.name)} · cu AI ${esc(lang.flag)}</div>
          <div class="note">Vorbești liber, despre ce vrei. Te ascultă singură, fără butoane. Când te blochezi, îi spui în română.</div>
        </div>
      </div>

      <p class="section-title">1. Cheia ta Anthropic</p>
      ${key ? `
        <div class="ai-box ok">
          <div>🔑 Cheie salvată pe acest telefon: <b>${esc(key.slice(0, 10))}…${esc(key.slice(-4))}</b></div>
          <div class="ai-row">
            <button class="btn small" id="testKey">Verifică</button>
            <button class="btn small ghost" id="delKey">Șterge cheia</button>
          </div>
          <div class="note" id="keyMsg"></div>
        </div>` : `
        <form class="ai-box" id="keyForm" autocomplete="off">
          <div class="note">Lipește aici cheia API (începe cu <b>sk-ant-</b>). O faci pe <b>platform.claude.com</b> → API keys. Rămâne doar pe telefonul acesta.</div>
          <div class="ai-row">
            <input id="keyInput" type="password" placeholder="sk-ant-…" autocomplete="off" spellcheck="false">
            <button class="btn small primary">Salvează</button>
          </div>
          <div class="note" id="keyMsg"></div>
        </form>`}

      <p class="section-title">2. Modelul AI</p>
      <div class="list">
        ${Object.entries(AI_MODELS).map(([id, m]) => `
          <button class="word-row model-row ${id === st.model ? 'active' : ''}" data-model="${id}">
            <div class="word-main">
              <div class="word">${id === st.model ? '◉' : '○'} ${esc(m.name)} <small class="tag">${esc(m.tag)}</small></div>
              <div class="note">$${m.in} / $${m.out} pe milion de jetoane · ${esc(m.est)}</div>
            </div>
          </button>`).join('')}
      </div>

      <p class="section-title">3. Nivelul</p>
      <div class="levels four">
        ${Object.entries(AI_LEVELS).map(([k, l]) => `
          <button class="level-btn ${k === st.level ? 'active' : ''}" data-level="${k}">${l.icon}<br>${l.name}</button>`).join('')}
      </div>
      <p class="level-desc">${esc(AI_LEVELS[st.level].desc)} Poți schimba oricând și în apel: „vorbește mai simplu”.</p>

      <p class="section-title">4. Scenariul tău</p>
      <textarea class="ai-input scenario" id="topic" rows="6" maxlength="2000" placeholder="Scrie tu, în română, ce vrei să exersezi. De exemplu:
• Ești chelner la o cafenea din Roma, eu comand micul dejun.
• Sunt la recepția unui hotel și am o problemă cu camera.
• Vorbim despre familie și hobby-uri; pune-mi multe întrebări.
• Corectează-mă la fiecare greșeală de gramatică.">${esc(st.scenario)}</textarea>
      <div class="note">Gol = ${esc(ch.name)} alege singură un subiect simplu. Poți schimba subiectul și din vorbă, în timpul apelului.</div>
      ${st.saved.length ? `<div class="note">Scenariile tale de până acum (atinge ca să-l folosești din nou):</div>
      <div class="topic-chips">
        ${st.saved.map((t, i) => `<span class="saved-sc"><button class="chip-light" data-saved="${i}">${esc(t.length > 60 ? `${t.slice(0, 60)}…` : t)}</button><button class="chip-x" data-del="${i}" aria-label="Șterge">✕</button></span>`).join('')}
      </div>` : ''}

      <p class="section-title">5. Vocea lui ${esc(ch.name)}</p>
      ${allVoices.length ? `
        <select class="ai-input" id="voice">
          <option value="">Automat (prima voce italiană)</option>
          ${allVoices.map((v) => `<option value="${esc(v.name)}" ${v.name === chosen ? 'selected' : ''}>${esc(v.name)}${v.localService ? ' · pe telefon' : ' · online'}</option>`).join('')}
        </select>` : '<p class="note">Telefonul nu are voci italiene instalate (Setări → Text în vorbire → instalează italiana).</p>'}
      <div class="ai-row rate-row">
        <span>🐢</span><input id="rate" type="range" min="0.6" max="1.2" step="0.05" value="${st.rate}"><span>🐇</span>
        <button class="btn small" id="tryVoice">🔊 Probă</button>
      </div>

      <p class="section-title">6. Cum te ascultă</p>
      <div class="ai-box">
        <div>🇮🇹 italiană: <span id="srIt">se verifică…</span></div>
        <div>🇷🇴 română: <span id="srRo">se verifică…</span></div>
        <button class="btn small" id="srInstall" hidden>⬇️ Descarcă pe telefon</button>
        <div class="note">La AI pleacă doar textul, niciodată sunetul.</div>
      </div>
      <p class="section-title">7. Cât te aștept când faci o pauză</p>
      <div class="ai-box">
        <div class="ai-row rate-row">
          <span>⚡</span><input id="wait" type="range" min="1" max="6" step="0.5" value="${st.wait}"><span>🐢</span>
          <b id="waitVal">${st.wait} s</b>
        </div>
        <div class="note">Dacă te oprești să te gândești între cuvinte, ${esc(ch.name)} așteaptă atâtea secunde de liniște înainte să considere că ai terminat. Dacă te întrerupe, mărește. Poți trimite și mai repede, cu butonul „➤ Gata”.</div>
        <label class="ai-row check-row"><input type="checkbox" id="check" ${st.check ? 'checked' : ''}> <span>Vreau să văd și să corectez ce a auzit telefonul înainte să trimit</span></label>
      </div>

      <p class="section-title">8. 🚗 Fără să te uiți la ecran</p>
      <div class="ai-box">
        <div><b>Când greșești, ${esc(ch.name)} te corectează:</b></div>
        ${[['it', '🇮🇹 În italiană, cu voce', `ex. „Attenzione: si dice «mi chiamo», non «io chiamo». Prova!”`],
           ['ro', '🇷🇴 Explicat în română, cu voce', 'ex. „Atenție, nu se spune «io chiamo», se spune «mi chiamo»”'],
           ['off', '📝 Doar scris pe ecran', 'în caseta galbenă 💡, fără voce']]
          .map(([v, t, d]) => `<label class="ai-row check-row"><input type="radio" name="fix" value="${v}" ${st.fix === v ? 'checked' : ''}> <span><b>${t}</b><br><small class="note">${esc(d)}</small></span></label>`).join('')}
        <label class="ai-row check-row"><input type="checkbox" id="sayRo" ${st.sayRo ? 'checked' : ''}> <span>Spune și traducerea în română după fiecare replică</span></label>
        <div class="note">🆘 <b>Când nu știi ce să spui:</b> zi <b>„aiuto”</b>. ${esc(ch.name)} îți spune „Spune în română ce vrei să zici”, tu spui în română, iar el îți dă fraza în italiană. Fără să atingi ecranul.</div>
        <div class="note">📱 La „Răspunde” apelul trece pe tot ecranul și se întoarce singur după cum ții telefonul (vertical sau culcat).</div>
        <div class="note">Pentru partea în română telefonul are nevoie de vocea română (Setări → Transformare text în vorbire → Google → Instalare date vocale → Română).</div>
      </div>

      <div class="ai-box spent">
        <div>💰 Cheltuit până acum cu AI: <b>${money(getSpent())}</b></div>
        <button class="link-btn" id="resetSpent">pune la zero</button>
      </div>

      <button class="btn primary big-btn" id="callBtn" ${key ? '' : 'disabled'}>📞 ${ch.gender === 'f' ? 'Sun-o' : 'Sună-l'} pe ${esc(ch.name)}</button>
      ${key ? '' : '<p class="footer-note">Pune întâi cheia, la pasul 1.</p>'}
      <p class="footer-note">Sfat: în consola Anthropic, la <b>Limits</b>, pune o limită lunară (de ex. 5 $), ca să nu ai surprize.</p>`;

    // cheia
    const kf = document.getElementById('keyForm');
    if (kf) kf.onsubmit = async (e) => {
      e.preventDefault();
      const v = document.getElementById('keyInput').value.trim();
      const msg = document.getElementById('keyMsg');
      if (!/^sk-ant-/.test(v)) { msg.textContent = 'Cheia trebuie să înceapă cu sk-ant-'; return; }
      msg.textContent = 'Verific cheia…';
      try {
        await apiCall('/models?limit=1', v);
        localStorage.setItem(AI_KEY, v);
        render();
      } catch (err) { msg.textContent = `❌ ${err.message}`; }
    };
    const tk = document.getElementById('testKey');
    if (tk) tk.onclick = async () => {
      const msg = document.getElementById('keyMsg');
      msg.textContent = 'Verific…';
      try { await apiCall('/models?limit=1', getKey()); msg.textContent = '✅ Cheia merge. (Verificarea e gratuită.)'; } catch (err) { msg.textContent = `❌ ${err.message}`; }
    };
    const dk = document.getElementById('delKey');
    if (dk) dk.onclick = () => { if (confirm('Ștergi cheia de pe acest telefon?')) { localStorage.removeItem(AI_KEY); render(); } };

    app.querySelectorAll('[data-model]').forEach((b) => { b.onclick = () => { st.model = b.dataset.model; saveAiSettings(st); render(); }; });
    app.querySelectorAll('[data-level]').forEach((b) => { b.onclick = () => { st.level = b.dataset.level; saveAiSettings(st); render(); }; });
    const topic = document.getElementById('topic');
    topic.onchange = () => { st.scenario = topic.value.trim(); saveAiSettings(st); };
    app.querySelectorAll('[data-saved]').forEach((b) => { b.onclick = () => { st.scenario = st.saved[Number(b.dataset.saved)]; saveAiSettings(st); render(); }; });
    app.querySelectorAll('[data-del]').forEach((b) => { b.onclick = () => { st.saved.splice(Number(b.dataset.del), 1); saveAiSettings(st); render(); }; });
    const voice = document.getElementById('voice');
    if (voice) voice.onchange = () => { localStorage.setItem(VOICE_PREF(base), voice.value); };
    const wait = document.getElementById('wait');
    wait.oninput = () => { document.getElementById('waitVal').textContent = `${wait.value} s`; };
    wait.onchange = () => { st.wait = Number(wait.value); saveAiSettings(st); };
    const chk = document.getElementById('check');
    chk.onchange = () => { st.check = chk.checked; saveAiSettings(st); };
    app.querySelectorAll('input[name="fix"]').forEach((r) => { r.onchange = () => { st.fix = r.value; saveAiSettings(st); }; });
    const sro = document.getElementById('sayRo');
    sro.onchange = () => { st.sayRo = sro.checked; saveAiSettings(st); };
    const rate = document.getElementById('rate');
    rate.onchange = () => { st.rate = Number(rate.value); saveAiSettings(st); };
    document.getElementById('tryVoice').onclick = () => {
      st.rate = Number(rate.value); saveAiSettings(st);
      speechSynthesis.cancel();
      sayAsync(`Ciao! Sono ${ch.name}. Come stai oggi?`, lang.tts, st.rate);
    };
    document.getElementById('resetSpent').onclick = () => { if (confirm('Pui contorul de cheltuieli la zero? (Nu schimbă nimic în contul Anthropic.)')) { localStorage.setItem(AI_SPENT, '0'); render(); } };
    document.getElementById('callBtn').onclick = () => {
      st.scenario = topic.value.trim();
      if (st.scenario) st.saved = [st.scenario, ...st.saved.filter((x) => x !== st.scenario)].slice(0, 8);
      saveAiSettings(st);
      go(`#/${lang.code}/apel-ai/suna`);
    };

    // recunoașterea locală
    const [it, ro] = await Promise.all([localSpeechStatus(lang.tts), localSpeechStatus('ro-RO')]);
    const sIt = document.getElementById('srIt');
    if (!sIt) return;
    sIt.textContent = localStatusText[it] || it;
    document.getElementById('srRo').textContent = localStatusText[ro] || ro;
    const inst = document.getElementById('srInstall');
    if (it === 'downloadable' || ro === 'downloadable') {
      inst.hidden = false;
      inst.onclick = async () => {
        inst.disabled = true; inst.textContent = '⏳ Se descarcă…';
        if (it === 'downloadable') await installLocalSpeech(lang.tts);
        if (ro === 'downloadable') await installLocalSpeech('ro-RO');
        render();
      };
    }
  }
  render();
  if ('speechSynthesis' in window && !speechSynthesis.getVoices().length) {
    speechSynthesis.addEventListener('voiceschanged', () => { if (location.hash.endsWith('/apel-ai')) render(); }, { once: true });
  }
}

/* ---------- ecran: apelul cu AI ---------- */
async function viewAiCall(lang) {
  const key = getKey();
  const back = `#/${lang.code}/apel-ai`;
  if (!key) { go(back); return; }
  const data = await getCall(lang);
  const ch = data?.character || { name: 'Marco', city: 'Roma', gender: 'm' };
  const st = aiSettings();
  const model = AI_MODELS[st.model];
  const lvl = AI_LEVELS[st.level];
  setHeader(`🤖 ${ch.name}`, back);

  const system = systemPrompt(st, ch);
  const messages = [];
  const log = []; // pentru rezumat
  let callCost = 0;
  let turns = 0;
  let ended = false;
  let paused = false;
  let busy = false;      // așteptăm AI sau vorbește personajul
  let rec = null;        // recunoașterea pornită acum
  let nextLang = 'it';   // în ce limbă te ascultă data viitoare
  let silentRounds = 0;
  let rateMul = 1;
  let started = 0;
  let clock = null;
  let camStream = null;
  let lastLine = { it: '', ro: '', tip: '' };
  let pending = null;    // ultimul mesaj netrimis (după o eroare)
  const localIt = await localSpeechStatus(lang.tts);
  const localRo = await localSpeechStatus('ro-RO');

  app.innerHTML = `
    <div class="call" id="call">
      <div class="call-top">
        <div>
          <div class="call-name">${esc(ch.name)} <small class="ai-badge">AI · ${esc(model.name)}</small></div>
          <div class="call-sub">📍 ${esc(ch.city)} · <span id="clock">te sună…</span></div>
        </div>
        <div class="top-right">
          <div class="cost-pill" id="cost" title="Cât a costat apelul până acum">💰 $0.0000</div>
          <button class="cam-btn" id="rotBtn" aria-label="Culcă ecranul">🔄</button>
          <button class="cam-btn" id="camBtn" aria-label="Pornește camera">📷</button>
        </div>
      </div>
      <div class="call-stage">
        <div class="avatar-wrap ringing" id="face">${avatarSVG()}</div>
        <div class="pip" id="pip"><video id="cam" autoplay playsinline muted></video><span>🙂<br>Tu</span></div>
        <div class="level-chip">${lvl.icon} ${esc(lvl.name)}${st.scenario ? ' · scenariul tău' : ''}</div>
        <div class="subs subs-over" id="subs"></div>
      </div>

      <div class="ring" id="ring">
        <p class="ring-title">${esc(ch.name)} te sună…</p>
        <p class="ring-scene">${st.scenario ? esc(st.scenario.length > 90 ? `${st.scenario.slice(0, 90)}…` : st.scenario) : 'Conversație liberă'}</p>
        <div class="ring-btns">
          <div><button class="round red" id="decline" aria-label="Respinge">📞</button><span>Respinge</span></div>
          <div><button class="round green" id="accept" aria-label="Răspunde">📞</button><span>Răspunde</span></div>
        </div>
      </div>

      <div class="call-ui" id="ui" hidden>
        <div class="tip" id="tip" hidden></div>
        <div class="you" id="you"></div>
        <button class="btn small done-btn" id="doneBtn" hidden>➤ Gata, am terminat</button>
        <form class="check-box" id="checkBox" hidden autocomplete="off">
          <div class="note">Asta a auzit telefonul. Corectează dacă e greșit:</div>
          <input id="checkInput" class="ai-input" type="text" autocomplete="off" spellcheck="false" enterkeyhint="send">
          <div class="check-btns">
            <button type="button" class="btn small" id="checkAgain">🎤 Spun din nou</button>
            <button class="btn small primary" id="checkSend">➤ Trimite</button>
          </div>
        </form>
        <div class="status" id="status"></div>
        <form class="type-form" id="typeForm" hidden autocomplete="off">
          <input id="typeInput" type="text" placeholder="Scrie în italiană sau în română…" autocomplete="off" spellcheck="false" enterkeyhint="send">
          <button class="send" aria-label="Trimite">➤</button>
        </form>
        <div class="controls">
          <button class="ctl" id="roBtn"><span>🇷🇴</span>Întreb în RO</button>
          <button class="ctl" id="repeatBtn"><span>🔁</span>Repetă</button>
          <button class="ctl mic-ctl" id="pauseBtn" aria-label="Pauză">⏸</button>
          <button class="ctl" id="typeBtn"><span>⌨️</span>Scrie</button>
          <button class="ctl hang" id="hangBtn"><span>📞</span>Închide</button>
        </div>
      </div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const face = $('face');
  const mouth = makeMouth(face);
  const ring = makeRingtone();
  const status = $('status');
  const you = $('you');

  let turn = null;       // ascultarea în curs (poate avea mai multe sesiuni de recunoaștere)
  function stopRec() {
    if (turn) { clearTimeout(turn.timer); turn = null; }
    $('doneBtn').hidden = true;
    if (rec) { const r = rec; rec = null; try { r.abort(); } catch { /* ignorăm */ } }
  }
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
    stopRec();
    clearInterval(clock);
    stopCam();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  };

  function setMood(m) {
    face.classList.remove('listening', 'happy', 'confused', 'ringing');
    if (m) face.classList.add(m);
  }
  function showCost() { $('cost').textContent = `💰 ${money(callCost)}`; }

  function renderSubs() {
    // ambele limbi, mereu vizibile, peste imaginea personajului
    const main = lastLine.dici || lastLine.it;
    $('subs').innerHTML = main ? `
      ${lastLine.dici ? '<div class="sub-coach">🧑‍🏫 Spune-i așa:</div>' : ''}
      <div class="sub-it">${esc(main)}</div>
      ${lastLine.ro ? `<div class="sub-ro">${esc(lastLine.ro)}</div>` : ''}` : '';
    const tip = $('tip');
    tip.hidden = !lastLine.tip;
    tip.innerHTML = lastLine.tip ? `💡 ${esc(lastLine.tip)}` : '';
  }

  // „aiuto” (sau „ajutor”, „rumeno”…) spus în italiană = vreau să întreb în română. Fără butoane.
  const HELP_WORDS = ['aiuto', 'aiutami', 'aiutatemi', 'ajutor', 'aiutor', 'a iutor', 'rumeno', 'romeno', 'rumena', 'romena', 'in rumeno', 'help'];
  const isHelpCall = (txt) => {
    const n = (txt || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!n || n.split(' ').length > 4) return false;
    return HELP_WORDS.some((w) => n === w || n.startsWith(`${w} `) || n.endsWith(` ${w}`) || n.includes(` ${w} `));
  };
  async function askInRomanian() {
    busy = true;
    setRoMode(true);
    you.textContent = '🆘 aiuto';
    status.textContent = '🇷🇴 Spune în română ce vrei să zici…';
    await sayAsync('Spune în română ce vrei să zici.', 'ro-RO', 1);
    busy = false;
    listenNow();
  }

  function setRoMode(on) {
    nextLang = on ? 'ro' : 'it';
    $('roBtn').classList.toggle('on', on);
  }

  // Un text în română cu bucăți italiene între ghilimele: româna cu vocea română, italiana cu cea italiană.
  const splitMixed = (text) => {
    const parts = [];
    const re = /[„“"«]([^”“"»]+)[”“"»]/g;
    let last = 0; let m;
    while ((m = re.exec(text))) {
      if (m.index > last) parts.push({ ro: true, t: text.slice(last, m.index) });
      parts.push({ ro: false, t: m[1] });
      last = re.lastIndex;
    }
    if (last < text.length) parts.push({ ro: true, t: text.slice(last) });
    return parts.map((p) => ({ ...p, t: p.t.replace(/^[\s,.;:!?–—-]+/, '').replace(/[:;,–—-]+\s*$/, '').trim() })).filter((p) => /[\p{L}\d]/u.test(p.t));
  };
  let talkId = 0;
  async function speakLine(line, slow = 1) {
    const my = ++talkId;
    const r = st.rate * rateMul * slow;
    if (line.dici) {
      // vocea de ajutor (română) îți spune fraza; Marco tace și așteaptă
      const alive = () => my === talkId && !ended;
      face.classList.add('coach');
      await sayAsync('În italiană spui așa:', 'ro-RO', 1);
      if (alive()) await sayAsync(line.dici, lang.tts, Math.min(r, 0.85) * 0.9);
      if (alive()) await new Promise((res) => setTimeout(res, 400));
      if (alive()) await sayAsync(line.dici, lang.tts, Math.min(r, 0.85) * 0.9);
      if (alive()) await sayAsync('Acum spune-i tu.', 'ro-RO', 1);
      face.classList.remove('coach');
      return;
    }
    mouth.start();
    if (st.fix === 'ro' && line.tip) {
      for (const p of splitMixed(line.tip)) {
        if (my !== talkId || ended) break;
        await sayAsync(p.t, p.ro ? 'ro-RO' : lang.tts, p.ro ? Math.max(r, 0.95) : r * 0.9);
      }
      if (my === talkId && !ended) await new Promise((res) => setTimeout(res, 350));
    }
    if (my === talkId && !ended) await sayAsync(line.it, lang.tts, r);
    if (st.sayRo && line.ro && my === talkId && !ended) await sayAsync(line.ro, 'ro-RO', Math.max(r, 0.95));
    mouth.stop();
  }
  async function giuliaSays(line) {
    if (ended) return;
    lastLine = line;
    renderSubs();
    setMood(null);
    status.textContent = '';
    await speakLine(line);
  }

  /* --- ascultarea automată ---
     Ascultăm continuu și considerăm că ai terminat doar după st.wait secunde de liniște.
     Dacă telefonul oprește singur recunoașterea (o face la pauze), o repornim și păstrăm textul. */
  const joinPieces = (list) => {
    // pe unele Android-uri fiecare rezultat repetă tot textul de până atunci: păstrăm doar varianta cea mai lungă
    const out = [];
    for (const raw of list) {
      const p = raw.trim();
      if (!p) continue;
      const last = out[out.length - 1];
      if (last && p.toLowerCase().startsWith(last.toLowerCase())) out[out.length - 1] = p;
      else if (last && last.toLowerCase().startsWith(p.toLowerCase())) continue;
      else out.push(p);
    }
    return out.join(' ');
  };

  function listenNow() {
    if (ended || paused || busy || rec || turn || !SRClass) return;
    const t = { committed: '', current: '', committedAlt: '', currentAlt: '', timer: null, heard: false, lang: nextLang };
    turn = t;
    setMood('listening');
    status.textContent = t.lang === 'ro' ? '🎤 Te ascult în ROMÂNĂ… spune ce vrei să zici' : '🎤 Te ascult… vorbește în italiană';
    you.textContent = '';
    const fullText = () => `${t.committed} ${t.current}`.replace(/\s+/g, ' ').trim();

    const finish = () => {
      if (turn !== t) return;
      const text = fullText();
      const alt = `${t.committedAlt} ${t.currentAlt}`.replace(/\s+/g, ' ').trim();
      stopRec();
      if (!text) { listenNow(); return; }
      silentRounds = 0;
      if (t.lang === 'it' && (isHelpCall(text) || isHelpCall(alt))) { askInRomanian(); return; }
      const tag = t.lang === 'ro' ? 'RO' : 'IT';
      setRoMode(false);
      const extra = alt && alt.toLowerCase() !== text.toLowerCase() ? alt : '';
      if (st.check) { askCheck(text, tag, extra); return; }
      send(text, tag, false, extra);
    };
    t.finish = finish;
    const arm = () => { clearTimeout(t.timer); t.timer = setTimeout(finish, st.wait * 1000); };

    const session = () => {
      if (turn !== t || ended || paused) return;
      const r = new SRClass();
      r.lang = t.lang === 'ro' ? 'ro-RO' : lang.tts;
      r.interimResults = true;
      r.continuous = true;
      r.maxAlternatives = 3;
      const isLocal = (t.lang === 'ro' ? localRo : localIt) === 'available';
      if (isLocal) { try { r.processLocally = true; } catch { /* ignorăm */ } }
      rec = r;
      let failed = null;
      r.onresult = (e) => {
        if (turn !== t) return;
        const pieces = [];
        const alts = [];
        for (let i = 0; i < e.results.length; i++) {
          pieces.push(e.results[i][0].transcript);
          alts.push((e.results[i][1] || e.results[i][0]).transcript);
        }
        t.current = joinPieces(pieces);
        t.currentAlt = joinPieces(alts);
        const txt = fullText();
        if (txt) {
          t.heard = true;
          you.textContent = `🗣️ ${txt}`;
          $('doneBtn').hidden = false;
          arm(); // ai vorbit: pornim din nou numărătoarea de liniște
        }
      };
      r.onerror = (e) => { failed = e.error; };
      r.onend = () => {
        if (rec !== r || turn !== t) return;
        rec = null;
        if (ended) return;
        t.committed = fullText();
        t.committedAlt = `${t.committedAlt} ${t.currentAlt}`.trim();
        t.current = '';
        t.currentAlt = '';
        if (failed === 'not-allowed' || failed === 'service-not-allowed') {
          pause('Microfonul nu e permis. Apasă pe 🔒 lângă adresă și permite microfonul, sau scrie cu ⌨️.');
          return;
        }
        if (failed === 'network') {
          pause('Recunoașterea vocii are nevoie de internet pe acest telefon. Verifică conexiunea, apoi apasă ▶.');
          return;
        }
        if (!t.heard) {
          silentRounds++;
          if (silentRounds >= 4) { stopRec(); pause('Nu te-am auzit de ceva vreme. Apasă ▶ când vrei să continui.'); return; }
        }
        // telefonul s-a oprit singur (de obicei la o pauză): repornim și așteptăm restul frazei
        setTimeout(session, 120);
      };
      try { r.start(); } catch { rec = null; setTimeout(session, 500); }
    };
    session();
  }

  /* --- verifici textul înainte să plece (opțional) --- */
  let checkTag = 'IT';
  function askCheck(text, tag, alt) {
    checkTag = tag;
    setMood(null);
    status.textContent = '';
    you.textContent = '';
    $('checkBox').hidden = false;
    $('checkInput').value = text;
    $('checkInput').dataset.orig = text;
    $('checkInput').dataset.alt = alt || '';
  }
  function hideCheck() { $('checkBox').hidden = true; }

  function pause(msg) {
    paused = true;
    stopRec();
    setMood(null);
    $('pauseBtn').textContent = '▶';
    $('pauseBtn').classList.add('paused');
    status.textContent = msg || '⏸ Pauză. Apasă ▶ ca să continui.';
  }
  function resume() {
    paused = false;
    silentRounds = 0;
    $('pauseBtn').textContent = '⏸';
    $('pauseBtn').classList.remove('paused');
    if (pending) { const p = pending; pending = null; send(p.text, p.tag, true); return; }
    listenNow();
  }

  /* --- trimitem la AI --- */
  async function send(text, tag, retry = false, alt = '') {
    if (ended) return;
    stopRec();
    hideCheck();
    busy = true;
    if (!retry) {
      messages.push({ role: 'user', content: `[${tag}] ${text}${alt ? `\n(the phone also heard: "${alt}")` : ''}` });
      log.push({ who: 'tu', text, tag });
      you.textContent = `${tag === 'RO' ? '🇷🇴' : '🗣️'} ${text}`;
    }
    setMood('happy');
    status.textContent = `💭 ${ch.name} se gândește…`;
    let resp = null;
    for (let attempt = 0; attempt < 3 && !resp; attempt++) {
      try {
        resp = await apiCall('/messages', key, {
          model: st.model,
          max_tokens: 2000,
          system,
          messages,
          cache_control: { type: 'ephemeral' },
          ...modelParams(st.model)
        });
      } catch (err) {
        if (ended) return;
        if (err.kind === 'busy' && attempt < 2) { status.textContent = err.message; await new Promise((r) => setTimeout(r, 2500 * (attempt + 1))); continue; }
        busy = false;
        pending = { text, tag };
        pause(`⚠️ ${err.message}${err.kind === 'key' ? ' Schimb-o din setări.' : ' Apasă ▶ ca să reîncerc.'}`);
        return;
      }
    }
    if (ended) return;
    const c = costOf(st.model, resp.usage);
    callCost += c;
    addSpent(c);
    showCost();
    turns++;
    messages.push({ role: 'assistant', content: resp.content });
    if (resp.stop_reason === 'refusal') {
      busy = false;
      pending = null;
      messages.pop(); messages.pop();
      lastLine = { it: 'Scusa, di questo non posso parlare. Parliamo d’altro?', ro: 'Scuze, despre asta nu pot vorbi. Vorbim despre altceva?', tip: '' };
      await giuliaSays(lastLine);
      listenNow();
      return;
    }
    const text2 = (resp.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    const line = parseReply(text2);
    if (/lent/i.test(line.rate)) rateMul = 0.8;
    else if (/rapid/i.test(line.rate)) rateMul = 1.15;
    else if (/normal/i.test(line.rate)) rateMul = 1;
    log.push({ who: line.dici ? 'coach' : 'giulia', ...line });
    await giuliaSays(line);
    busy = false;
    listenNow();
  }

  async function startConversation() {
    // Primul mesaj: o indicație ca personajul să înceapă.
    messages.push({ role: 'user', content: '[SCRIS] (Apelul tocmai a început. Salută-mă și începe conversația despre subiect.)' });
    busy = true;
    status.textContent = '💭 …';
    try {
      const resp = await apiCall('/messages', key, {
        model: st.model, max_tokens: 2000, system, messages,
        cache_control: { type: 'ephemeral' }, ...modelParams(st.model)
      });
      if (ended) return;
      const c = costOf(st.model, resp.usage);
      callCost += c; addSpent(c); showCost();
      messages.push({ role: 'assistant', content: resp.content });
      const line = parseReply((resp.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
      log.push({ who: 'giulia', ...line });
      await giuliaSays(line);
      busy = false;
      listenNow();
    } catch (err) {
      busy = false;
      messages.length = 0;
      pause(`⚠️ ${err.message}`);
      $('pauseBtn').onclick = () => { $('pauseBtn').onclick = togglePause; resume(); startConversation(); };
    }
  }

  function togglePause() {
    if (paused) resume();
    else pause();
  }

  function endCall() {
    if (ended) return;
    const secs = started ? Math.round((Date.now() - started) / 1000) : 0;
    runCleanup();
    const tips = log.filter((l) => l.who === 'giulia' && l.tip);
    setHeader(`🤖 ${ch.name}`, back);
    app.innerHTML = `
      <div class="result">
        <div class="score">📞</div>
        <h2>Apel încheiat</h2>
        <p>${Math.floor(secs / 60)} min ${secs % 60} s · ${log.filter((l) => l.who === 'tu').length} replici ale tale · cost <b>${money(callCost)}</b></p>
        <p class="note">Total cheltuit cu AI: ${money(getSpent())} · model ${esc(model.name)}</p>
      </div>
      ${tips.length ? `<p class="section-title">💡 Ce ai învățat (sfaturile lui ${esc(ch.name)})</p>
        <div class="list">${tips.map((t) => `<div class="word-row"><div class="word-main"><div class="trans">${esc(t.tip)}</div></div></div>`).join('')}</div>` : ''}
      <p class="section-title">Conversația</p>
      <div class="list">
        ${log.map((l) => l.who === 'coach' ? `
          <div class="word-row">
            <div class="word-main"><div class="note">🧑‍🏫 Spune-i așa:</div><div class="word">${esc(l.dici)}</div><div class="trans">${esc(l.ro)}</div></div>
            ${speakBtn(l.dici, lang.tts)}
          </div>` : l.who === 'giulia' ? `
          <div class="word-row">
            <div class="word-main"><div class="word">${esc(l.it)}</div><div class="trans">${esc(l.ro)}</div></div>
            ${speakBtn(l.it, lang.tts)}
          </div>` : `
          <div class="word-row you-row"><div class="word-main"><div class="note">Tu ${l.tag === 'RO' ? '🇷🇴' : ''}: ${esc(l.text)}</div></div></div>`).join('')}
      </div>
      <div class="stack">
        <a class="btn primary" href="#/${lang.code}/apel-ai/suna" id="again">📞 Sună din nou</a>
        <a class="btn" href="${back}">⚙️ Schimbă setările</a>
      </div>`;
    const again = document.getElementById('again');
    again.onclick = (e) => { e.preventDefault(); router(); };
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
    if (!SRClass) { $('typeForm').hidden = false; status.textContent = 'Browserul nu te poate asculta: scrie răspunsurile.'; }
    startConversation();
  };
  $('decline').onclick = () => { runCleanup(); go(back); };
  $('hangBtn').onclick = endCall;
  $('doneBtn').onclick = () => { if (turn?.finish) turn.finish(); };
  $('checkBox').onsubmit = (e) => {
    e.preventDefault();
    const inp = $('checkInput');
    const v = inp.value.trim();
    if (!v || busy) return;
    const edited = v !== inp.dataset.orig;
    send(v, edited ? 'SCRIS' : checkTag, false, edited ? '' : inp.dataset.alt);
  };
  $('checkAgain').onclick = () => {
    hideCheck();
    if (checkTag === 'RO') setRoMode(true);
    listenNow();
  };
  $('pauseBtn').onclick = togglePause;
  $('roBtn').onclick = () => {
    const on = nextLang !== 'ro';
    setRoMode(on);
    if (busy) { status.textContent = on ? 'Data viitoare te ascult în română 🇷🇴' : ''; return; }
    stopRec();
    if (paused) resume(); else listenNow();
  };
  $('repeatBtn').onclick = async () => {
    if (!(lastLine.it || lastLine.dici) || busy) return;
    stopRec();
    busy = true;
    await speakLine(lastLine, 0.8);
    busy = false;
    listenNow();
  };
  // Atingi fața ca s-o întrerupi și să vorbești tu.
  face.onclick = () => {
    if (!mouth || !face.classList.contains('talking')) return;
    talkId++;
    speechSynthesis.cancel();
  };
  $('typeBtn').onclick = () => {
    const f = $('typeForm');
    f.hidden = !f.hidden;
    if (!f.hidden) { pause('⌨️ Scrie mai jos. Apasă ▶ ca să te ascult din nou.'); $('typeInput').focus(); }
  };
  $('typeForm').onsubmit = (e) => {
    e.preventDefault();
    const v = $('typeInput').value.trim();
    if (!v || busy) return;
    $('typeInput').value = '';
    $('typeForm').hidden = true;
    paused = false;
    $('pauseBtn').textContent = '⏸';
    $('pauseBtn').classList.remove('paused');
    send(v, 'SCRIS');
  };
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
