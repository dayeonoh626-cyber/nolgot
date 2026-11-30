// 말벗 — 6개 언어로 AI와 대화하고, 내가 쓴 문장을 교정·설명받는 앱
import Anthropic from './vendor/anthropic-sdk-1.8.0.js';

/* ───────── 설정값 ───────── */

const LANGS = {
  en: { name: 'English', ko: '영어', flag: '🇺🇸', speech: 'en-US', placeholder: 'Type in English…' },
  de: { name: 'Deutsch', ko: '독일어', flag: '🇩🇪', speech: 'de-DE', placeholder: 'Schreib auf Deutsch…' },
  fr: { name: 'Français', ko: '프랑스어', flag: '🇫🇷', speech: 'fr-FR', placeholder: 'Écris en français…' },
  zh: { name: '中文', ko: '중국어', flag: '🇨🇳', speech: 'zh-CN', placeholder: '用中文写…', cjk: true },
  ja: { name: '日本語', ko: '일본어', flag: '🇯🇵', speech: 'ja-JP', placeholder: '日本語で書いてね…', cjk: true },
  es: { name: 'Español', ko: '스페인어', flag: '🇪🇸', speech: 'es-ES', placeholder: 'Escribe en español…' },
};

const LEVELS = {
  beginner: {
    label: '초급',
    prompt: 'Beginner (CEFR A1–A2, HSK 1–3, JLPT N5–N4). Use very short, simple sentences, the most common words and mostly present tense. For Japanese use です/ます form.',
  },
  intermediate: {
    label: '중급',
    prompt: 'Intermediate (CEFR B1–B2, HSK 4–5, JLPT N3–N2). Use everyday natural sentences with some varied tenses and common idioms.',
  },
  advanced: {
    label: '고급',
    prompt: 'Advanced (CEFR C1–C2, HSK 6+, JLPT N1). Speak like a native: natural speed, idioms and nuance are welcome.',
  },
};

const TOPICS = [
  { id: 'free', label: '자유 대화', prompt: 'Free conversation about anything the learner brings up. You are a friendly new friend.' },
  { id: 'intro', label: '자기소개', prompt: 'Getting to know each other: names, where you are from, work or study, family, hobbies.' },
  { id: 'cafe', label: '카페·식당', prompt: 'Role-play: you are a server at a café/restaurant in a country where the language is spoken; the learner is a customer ordering.' },
  { id: 'travel', label: '여행·길찾기', prompt: 'Role-play: the learner is a traveler asking for directions, tickets, hotel check-in and recommendations; you are a helpful local.' },
  { id: 'shop', label: '쇼핑', prompt: 'Role-play: you are a shop assistant; the learner is shopping for clothes, sizes, colors, prices and returns.' },
  { id: 'daily', label: '일상·취미', prompt: 'Chatting about daily life, weekend plans, hobbies, food, movies and music.' },
  { id: 'work', label: '회사·면접', prompt: 'Role-play: a job interview or small talk with a colleague at work. Use a polite/formal register.' },
  { id: 'doctor', label: '병원·약국', prompt: 'Role-play: you are a doctor or pharmacist; the learner describes symptoms and asks about medicine.' },
  { id: 'custom', label: '직접 입력', prompt: '' },
];

const MAX_HISTORY = 40; // API로 보내는 최근 메시지 수 (비용 관리)
const START = '[START]';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['correction', 'reply', 'reply_reading', 'reply_ko', 'vocab', 'suggestions'],
  properties: {
    correction: {
      type: 'object',
      additionalProperties: false,
      required: ['status', 'corrected', 'natural', 'explanation', 'points'],
      properties: {
        status: { type: 'string', enum: ['none', 'good', 'fixed', 'translated'] },
        corrected: { type: 'string' },
        natural: { type: 'string' },
        explanation: { type: 'string' },
        points: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['original', 'fixed', 'why'],
            properties: {
              original: { type: 'string' },
              fixed: { type: 'string' },
              why: { type: 'string' },
            },
          },
        },
      },
    },
    reply: { type: 'string' },
    reply_reading: { type: 'string' },
    reply_ko: { type: 'string' },
    vocab: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['word', 'reading', 'meaning'],
        properties: { word: { type: 'string' }, reading: { type: 'string' }, meaning: { type: 'string' } },
      },
    },
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'ko'],
        properties: { text: { type: 'string' }, ko: { type: 'string' } },
      },
    },
  },
};

function systemPrompt(conv) {
  const L = LANGS[conv.lang];
  const level = LEVELS[conv.level];
  const topic = conv.topic === 'custom'
    ? `Role-play / topic chosen by the learner (written in Korean): "${conv.customTopic}"`
    : TOPICS.find(t => t.id === conv.topic).prompt;
  const reading = conv.lang === 'zh'
    ? 'Pinyin with tone marks for the whole reply.'
    : conv.lang === 'ja'
      ? 'The whole reply written in hiragana (kana only, spaces between words).'
      : 'Always an empty string for this language.';
  return `You are a warm, encouraging conversation partner and language tutor for a native Korean speaker who is learning ${L.name} (${L.ko}).

Learner level: ${level.prompt}
Topic / scenario: ${topic}

Every turn you do two jobs and answer only with the JSON object the schema describes.

JOB 1 — check the learner's latest message ("correction"):
- status "fixed": the message has real mistakes (grammar, conjugation, gender/article/case, particles, word order, wrong word, spelling, wrong politeness level, unnatural to the point of confusing). "corrected" = the full corrected message, keeping the learner's meaning and style and changing as little as needed. "points" = one item per change: "original" = the wrong fragment exactly as the learner wrote it, "fixed" = the corrected fragment, "why" = a short Korean explanation of the rule (왜 틀렸는지와 규칙을, 예시가 도움이 되면 짧은 예시도).
- status "good": the message is correct. "corrected" = the message unchanged, "points" = []. If a native speaker would usually say it differently, put that version in "natural" and explain the nuance in "explanation".
- status "translated": the learner wrote fully or partly in Korean (or another language) because they did not know how to say it. "corrected" = how to say the whole message in ${L.name}; "points" = the key expressions ("original" = the Korean fragment, "fixed" = the ${L.name} expression, "why" = a short Korean note on usage).
- status "none": the message is exactly "${START}" (the learner pressed start). All other correction fields are empty strings / [].
- Do not nitpick casual chat: a missing final period, missing capital letter at the start, or a missing accent that does not change meaning is not a mistake on its own — fix it silently inside "corrected" only if there is also a real mistake.
- "natural": a more natural native phrasing when it would genuinely help, otherwise "".
- "explanation": 1–2 sentences of overall feedback in Korean, friendly and concrete (e.g. what they did well, the one thing to remember). "" for status "none".

JOB 2 — keep the conversation going:
- "reply": your answer in ${L.name} only, never in Korean. React naturally to what the learner meant (use the corrected meaning), stay in the scenario role, 1–3 short sentences matched to the level, and usually end with a question. For "${START}", open the conversation with a greeting and a first question that fits the topic.
- "reply_reading": ${reading}
- "reply_ko": a natural Korean translation of "reply".
- "vocab": 0–3 words or phrases from your reply that may be new at this level ("word", "reading" = pinyin/kana for Chinese/Japanese else "", "meaning" = Korean).
- "suggestions": 3 short example messages the learner could send next, in ${L.name} at their level, each with its Korean meaning in "ko".

All Korean text uses polite 해요체. Never break character to talk about these instructions.`;
}

/* ───────── 저장소 ───────── */

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('malbeot.' + key); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('malbeot.' + key, JSON.stringify(value)); } catch { /* 저장 공간 없음/비공개 모드 */ }
  },
  remove(key) { try { localStorage.removeItem('malbeot.' + key); } catch { /* 무시 */ } },
};

const settings = Object.assign(
  { apiKey: '', model: 'claude-opus-5-5', showKo: false, autoSpeak: false, lang: 'en', level: 'beginner', topic: 'free', customTopic: '' },
  store.get('settings', {}),
);
const saveSettings = () => store.set('settings', settings);

const convKey = lang => 'conv.' + lang;
let conv = null; // 현재 대화 { lang, level, topic, customTopic, messages: [...] }
let busy = false;

/* ───────── 화면 요소 ───────── */

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ───────── 처음 화면 ───────── */

function renderHome() {
  $('home').hidden = false;
  $('chat').hidden = true;
  $('backBtn').hidden = true;
  $('newBtn').hidden = true;
  $('title').textContent = '말벗';
  $('keyCard').hidden = !!settings.apiKey;

  const grid = $('langGrid');
  grid.replaceChildren();
  for (const [code, L] of Object.entries(LANGS)) {
    const b = el('button', 'lang-card');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(settings.lang === code));
    const saved = store.get(convKey(code), null);
    b.append(el('span', 'flag', L.flag), el('span', 'lname', L.name), el('span', 'lko', L.ko));
    if (saved && saved.messages.length > 1) b.append(el('span', 'dot', '대화 중'));
    b.onclick = () => { settings.lang = code; saveSettings(); renderHome(); };
    grid.append(b);
  }

  const seg = $('levelSeg');
  seg.replaceChildren();
  for (const [id, lv] of Object.entries(LEVELS)) {
    const b = el('button', '', lv.label);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(settings.level === id));
    b.onclick = () => { settings.level = id; saveSettings(); renderHome(); };
    seg.append(b);
  }

  const chips = $('topicChips');
  chips.replaceChildren();
  for (const t of TOPICS) {
    const b = el('button', 'chip', t.label);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(settings.topic === t.id));
    b.onclick = () => { settings.topic = t.id; saveSettings(); renderHome(); if (t.id === 'custom') $('customTopic').focus(); };
    chips.append(b);
  }
  $('customTopic').hidden = settings.topic !== 'custom';
  $('customTopic').value = settings.customTopic;

  const saved = store.get(convKey(settings.lang), null);
  const resume = $('resumeBtn');
  resume.hidden = !(saved && saved.messages.length > 1);
  if (!resume.hidden) {
    const topicLabel = saved.topic === 'custom' ? saved.customTopic : TOPICS.find(t => t.id === saved.topic)?.label;
    resume.textContent = `이어서 하기 · ${LEVELS[saved.level].label} · ${topicLabel}`;
  }
  $('startBtn').textContent = `${LANGS[settings.lang].flag} ${LANGS[settings.lang].ko}로 새 대화 시작`;
}

$('customTopic').addEventListener('input', e => { settings.customTopic = e.target.value; saveSettings(); });
$('keyCardBtn').onclick = () => openSettings();

$('startBtn').onclick = () => {
  if (!settings.apiKey) { openSettings(); return; }
  if (settings.topic === 'custom' && !settings.customTopic.trim()) { toast('주제를 입력해 주세요'); $('customTopic').focus(); return; }
  const old = store.get(convKey(settings.lang), null);
  if (old && old.messages.length > 1 && !confirm('이 언어의 이전 대화를 지우고 새로 시작할까요?')) return;
  conv = {
    lang: settings.lang, level: settings.level, topic: settings.topic,
    customTopic: settings.customTopic.trim(), messages: [],
  };
  openChat();
  send(START);
};

$('resumeBtn').onclick = () => {
  conv = store.get(convKey(settings.lang), null);
  if (conv) openChat();
};

$('backBtn').onclick = () => { stopSpeaking(); renderHome(); };
$('newBtn').onclick = () => {
  if (busy || !confirm('지금 대화를 지우고 같은 설정으로 새로 시작할까요?')) return;
  conv = { ...conv, messages: [] };
  renderLog();
  send(START);
};

/* ───────── 대화 화면 ───────── */

function openChat() {
  const L = LANGS[conv.lang];
  $('home').hidden = true;
  $('chat').hidden = false;
  $('backBtn').hidden = false;
  $('newBtn').hidden = false;
  const topicLabel = conv.topic === 'custom' ? conv.customTopic : TOPICS.find(t => t.id === conv.topic).label;
  $('title').textContent = `${L.flag} ${L.ko} · ${LEVELS[conv.level].label} · ${topicLabel}`;
  $('input').placeholder = `${L.placeholder}  (한국어도 OK)`;
  $('input').lang = L.speech;
  $('micBtn').hidden = !SpeechRec;
  renderLog();
}

function renderLog() {
  const log = $('log');
  log.replaceChildren();
  for (const m of conv.messages) log.append(renderMessage(m));
  const last = [...conv.messages].reverse().find(m => m.role === 'assistant');
  renderSuggestions(last?.data?.suggestions || []);
  scrollDown();
}

function scrollDown() {
  requestAnimationFrame(() => { const log = $('log'); log.scrollTop = log.scrollHeight; });
}

function renderMessage(m) {
  if (m.role === 'user') {
    if (m.text === START) return document.createComment('start');
    const wrap = el('div', 'row me');
    wrap.append(el('div', 'bubble me', m.text));
    if (m.correction) wrap.append(renderCorrection(m.text, m.correction));
    return wrap;
  }
  const d = m.data;
  const wrap = el('div', 'row ai');
  const bubble = el('div', 'bubble ai');
  const text = el('div', 'reply', d.reply);
  text.lang = LANGS[conv.lang].speech;
  bubble.append(text);
  if (d.reply_reading) bubble.append(el('div', 'reading', d.reply_reading));

  const ko = el('div', 'ko', d.reply_ko);
  ko.hidden = !settings.showKo;
  bubble.append(ko);

  if (d.vocab?.length) {
    const v = el('div', 'vocab');
    for (const w of d.vocab) {
      const item = el('span', 'word');
      const head = el('b', '', w.word);
      head.lang = LANGS[conv.lang].speech;
      item.append(head);
      if (w.reading) item.append(el('i', '', w.reading));
      item.append(document.createTextNode(' ' + w.meaning));
      v.append(item);
    }
    bubble.append(v);
  }

  const tools = el('div', 'tools');
  const speakBtn = el('button', 'tool', '🔊 듣기');
  speakBtn.type = 'button';
  speakBtn.onclick = () => speak(d.reply);
  const koBtn = el('button', 'tool', ko.hidden ? '번역 보기' : '번역 숨기기');
  koBtn.type = 'button';
  koBtn.onclick = () => { ko.hidden = !ko.hidden; koBtn.textContent = ko.hidden ? '번역 보기' : '번역 숨기기'; };
  tools.append(speakBtn, koBtn);
  if (!('speechSynthesis' in window)) speakBtn.hidden = true;
  bubble.append(tools);
  wrap.append(bubble);
  return wrap;
}

const STATUS = {
  good: { cls: 'good', label: '👍 완벽해요' },
  fixed: { cls: 'fixed', label: '✏️ 이렇게 고쳐 보세요' },
  translated: { cls: 'translated', label: '💬 이렇게 말하면 돼요' },
};

function renderCorrection(original, c) {
  const s = STATUS[c.status];
  if (!s) return document.createComment('no correction');
  const card = el('div', `correction ${s.cls}`);
  card.append(el('div', 'c-head', c.status === 'good' && c.natural ? '👍 맞았어요' : s.label));

  if (c.status === 'fixed' && c.corrected) {
    const [del, ins] = diffMarkup(original, c.corrected, LANGS[conv.lang].cjk);
    const a = el('div', 'c-line before'); a.append(el('span', 'c-tag', '내 문장'), del);
    const b = el('div', 'c-line after'); b.append(el('span', 'c-tag', '고친 문장'), ins);
    b.lang = LANGS[conv.lang].speech;
    card.append(a, b);
  } else if (c.status === 'translated' && c.corrected) {
    const b = el('div', 'c-line after');
    b.append(el('span', 'c-tag', LANGS[conv.lang].ko), el('span', '', c.corrected));
    b.lang = LANGS[conv.lang].speech;
    card.append(b);
  }

  if (c.points?.length) {
    const ul = el('ul', 'c-points');
    for (const p of c.points) {
      const li = el('li');
      const frag = el('div', 'c-frag');
      if (p.original) frag.append(el('s', '', p.original), document.createTextNode(' → '));
      frag.append(el('b', '', p.fixed));
      li.append(frag, el('div', 'c-why', p.why));
      ul.append(li);
    }
    card.append(ul);
  }

  if (c.natural && c.natural !== c.corrected) {
    const n = el('div', 'c-line natural');
    n.append(el('span', 'c-tag', '더 자연스럽게'), el('span', '', c.natural));
    n.lang = LANGS[conv.lang].speech;
    card.append(n);
  }
  if (c.explanation) card.append(el('p', 'c-expl', c.explanation));

  const practice = c.status === 'good' ? c.natural : c.corrected;
  if (practice && 'speechSynthesis' in window) {
    const t = el('div', 'tools');
    const sb = el('button', 'tool', '🔊 바른 문장 듣기');
    sb.type = 'button';
    sb.onclick = () => speak(practice);
    t.append(sb);
    card.append(t);
  }
  return card;
}

// 내 문장과 고친 문장의 차이를 단어(중국어·일본어는 글자) 단위로 표시
function diffMarkup(a, b, byChar) {
  const tok = s => byChar ? Array.from(s) : (s.match(/\s+|[^\s]+/g) || []);
  const A = tok(a), B = tok(b);
  const delEl = el('span', 'diff'), insEl = el('span', 'diff');
  if (A.length * B.length > 250000) { delEl.textContent = a; insEl.textContent = b; return [delEl, insEl]; }
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const push = (parent, text, mark) => {
    const last = parent.lastChild;
    const isWs = /^\s+$/.test(text);
    if (mark && !isWs) {
      if (last && last.nodeName === mark.toUpperCase()) last.textContent += text;
      else parent.append(el(mark, '', text));
    } else parent.append(document.createTextNode(text));
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { push(delEl, A[i]); push(insEl, B[j]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push(delEl, A[i], 'del'); i++; }
    else { push(insEl, B[j], 'ins'); j++; }
  }
  while (i < n) push(delEl, A[i++], 'del');
  while (j < m) push(insEl, B[j++], 'ins');
  return [delEl, insEl];
}

function renderSuggestions(list) {
  const box = $('suggest');
  box.replaceChildren();
  if (!list.length) return;
  box.append(el('span', 'suggest-label', '💡 이렇게 답해 볼까요?'));
  for (const s of list) {
    const b = el('button', 'sugg');
    b.type = 'button';
    const t = el('span', 's-text', s.text);
    t.lang = LANGS[conv.lang].speech;
    b.append(t, el('span', 's-ko', s.ko));
    b.onclick = () => { const i = $('input'); i.value = s.text; autoGrow(); i.focus(); };
    box.append(b);
  }
}

function showTyping(on) {
  const existing = $('typing');
  if (!on) { existing?.remove(); return; }
  if (existing) return;
  const row = el('div', 'row ai');
  row.id = 'typing';
  const b = el('div', 'bubble ai typing');
  b.append(el('i'), el('i'), el('i'));
  row.append(b);
  $('log').append(row);
  scrollDown();
}

/* ───────── Claude API ───────── */

let client = null;
let clientKey = '';
function getClient() {
  if (!client || clientKey !== settings.apiKey) {
    // 사용자가 직접 넣은 자기 키로 이 기기 브라우저에서 바로 호출하는 앱이라 브라우저 사용을 허용
    client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
    clientKey = settings.apiKey;
  }
  return client;
}

function apiMessages() {
  let msgs = conv.messages.slice(-MAX_HISTORY);
  while (msgs.length && msgs[0].role !== 'user') msgs = msgs.slice(1);
  return msgs.map(m => m.role === 'user'
    ? { role: 'user', content: m.text }
    : { role: 'assistant', content: m.raw });
}

async function askClaude() {
  const params = {
    model: settings.model,
    max_tokens: 16000,
    system: systemPrompt(conv),
    messages: apiMessages(),
    cache_control: { type: 'ephemeral' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
  };
  // 안전 분류기가 요청을 거절하면 서버가 다른 모델로 이어서 답하도록 (Haiku는 미지원)
  if (settings.model !== 'claude-haiku-5-5') {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  const res = await getClient().beta.messages.create(params);

  if (res.stop_reason === 'refusal') throw new Error('이 메시지에는 답할 수 없어요. 다른 표현으로 다시 써 주세요.');
  if (res.stop_reason === 'max_tokens') throw new Error('답이 너무 길어져서 끊겼어요. 다시 보내 주세요.');

  // 대체 모델로 넘어간 경우, 마지막 fallback 블록 뒤의 텍스트만 사용
  let blocks = res.content;
  const lastFallback = blocks.map(b => b.type).lastIndexOf('fallback');
  if (lastFallback >= 0) blocks = blocks.slice(lastFallback + 1);
  const raw = blocks.filter(b => b.type === 'text').map(b => b.text).join('');
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('응답을 읽지 못했어요. 다시 보내 주세요.'); }
  return { raw, data };
}

function friendlyError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.';
  if (err instanceof Anthropic.PermissionDeniedError) return '이 키로는 이 모델을 쓸 수 없어요. 설정에서 다른 모델을 골라 보세요.';
  if (err instanceof Anthropic.RateLimitError) return '요청이 너무 많아요. 잠시 후 다시 보내 주세요.';
  if (err instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(err.message)) return 'API 크레딧이 부족해요. console.anthropic.com에서 충전해 주세요.';
    return '요청이 거절됐어요: ' + (err.error?.error?.message || err.message);
  }
  if (err instanceof Anthropic.APIConnectionError) return '인터넷 연결을 확인해 주세요.';
  if (err instanceof Anthropic.APIError) return `서버 오류가 났어요 (${err.status ?? '?'}). 잠시 후 다시 보내 주세요.`;
  return err.message || String(err);
}

async function send(text) {
  if (busy) return;
  if (!settings.apiKey) { openSettings(); return; }
  busy = true;
  $('sendBtn').disabled = true;
  stopSpeaking();

  const userMsg = { role: 'user', text };
  conv.messages.push(userMsg);
  const userNode = renderMessage(userMsg);
  $('log').append(userNode);
  renderSuggestions([]);
  showTyping(true);

  try {
    const { raw, data } = await askClaude();
    if (data.correction?.status && data.correction.status !== 'none') userMsg.correction = data.correction;
    const aiMsg = { role: 'assistant', raw, data };
    conv.messages.push(aiMsg);
    store.set(convKey(conv.lang), conv);
    showTyping(false);
    userNode.replaceWith(renderMessage(userMsg));
    $('log').append(renderMessage(aiMsg));
    renderSuggestions(data.suggestions || []);
    scrollDown();
    if (settings.autoSpeak) speak(data.reply);
  } catch (err) {
    console.error(err);
    showTyping(false);
    conv.messages.pop(); // 실패한 메시지는 기록에서 빼고 입력창으로 돌려놓기
    userNode.remove();
    if (text !== START) { $('input').value = text; autoGrow(); }
    const row = el('div', 'row ai');
    const b = el('div', 'bubble error', friendlyError(err));
    const retry = el('button', 'tool', '다시 시도');
    retry.type = 'button';
    retry.onclick = () => { row.remove(); $('input').value = ''; send(text); };
    b.append(el('br'), retry);
    row.append(b);
    $('log').append(row);
    scrollDown();
  } finally {
    busy = false;
    $('sendBtn').disabled = false;
  }
}

/* ───────── 입력창 ───────── */

const input = $('input');
function autoGrow() {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 140) + 'px';
}
input.addEventListener('input', autoGrow);
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
});
$('composer').addEventListener('submit', e => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || busy) return;
  input.value = '';
  autoGrow();
  send(text);
});

/* ───────── 음성: 듣기(TTS) · 말하기(음성 인식) ───────── */

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const lang = LANGS[conv.lang].speech;
  u.lang = lang;
  u.rate = conv.level === 'beginner' ? 0.85 : 1;
  const voice = speechSynthesis.getVoices().find(v => v.lang.replace('_', '-').startsWith(lang))
    || speechSynthesis.getVoices().find(v => v.lang.startsWith(lang.slice(0, 2)));
  if (voice) u.voice = voice;
  speechSynthesis.speak(u);
}
function stopSpeaking() { if ('speechSynthesis' in window) speechSynthesis.cancel(); }

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
$('micBtn').onclick = () => {
  if (!SpeechRec) return;
  if (rec) { rec.stop(); return; }
  rec = new SpeechRec();
  rec.lang = LANGS[conv.lang].speech;
  rec.interimResults = true;
  const before = input.value ? input.value.trimEnd() + ' ' : '';
  rec.onresult = e => {
    input.value = before + Array.from(e.results).map(r => r[0].transcript).join('');
    autoGrow();
  };
  rec.onerror = e => { if (e.error !== 'aborted' && e.error !== 'no-speech') toast('음성 인식 오류: ' + e.error); };
  rec.onend = () => { rec = null; $('micBtn').classList.remove('on'); };
  $('micBtn').classList.add('on');
  rec.start();
};

/* ───────── 설정 ───────── */

function openSettings() {
  $('apiKey').value = settings.apiKey;
  $('model').value = settings.model;
  $('showKo').checked = settings.showKo;
  $('autoSpeak').checked = settings.autoSpeak;
  $('settings').showModal();
}
$('settingsBtn').onclick = openSettings;
$('settingsForm').addEventListener('submit', () => {
  settings.apiKey = $('apiKey').value.trim();
  settings.model = $('model').value;
  settings.showKo = $('showKo').checked;
  settings.autoSpeak = $('autoSpeak').checked;
  saveSettings();
  toast('저장했어요');
  if (!$('home').hidden) renderHome(); else renderLog();
});
$('settings').addEventListener('click', e => { if (e.target === $('settings')) $('settings').close(); });
$('wipeBtn').onclick = () => {
  if (!confirm('6개 언어의 대화 기록을 모두 지울까요?')) return;
  for (const code of Object.keys(LANGS)) store.remove(convKey(code));
  $('settings').close();
  conv = null;
  renderHome();
  toast('대화 기록을 지웠어요');
};

/* ───────── 시작 ───────── */

renderHome();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
