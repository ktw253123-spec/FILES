import { createBackend, tokenStore, errorText } from './backend.js';
import { derive, tasteStats, insights, poleOf } from './stats.js';
import { AXES, KINDS } from './axes.js';
import { generateSpec } from './generate.js';
import { renderVariant, variantDetail } from './render.js';
import { loadPicsumPool, setUploadUrlResolver, prepareUpload } from './photos.js';

const api = createBackend();
const tokens = tokenStore(api.mode);
setUploadUrlResolver(api.photoUrl);

const $app = document.getElementById('app');
const S = { token: null, st: null, d: null, play: null, unsub: null, route: '', busy: false };

// ── 유틸 ──
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const other = (k) => (k === 'a' ? 'b' : 'a');
const partnerName = () => S.st?.partner?.nickname || '상대';
const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);

let toastTimer;
function toast(html, ms = 2600) {
  const t = document.getElementById('toast');
  t.innerHTML = html;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function preserveParams() {
  const q = new URLSearchParams(location.search);
  const keep = new URLSearchParams();
  for (const k of ['mock', 'as']) if (q.has(k)) keep.set(k, q.get(k));
  const s = keep.toString();
  return s ? `?${s}` : '';
}
function inviteLink(code) {
  const q = new URLSearchParams(preserveParams());
  q.delete('as');
  q.set('code', code);
  return `${location.origin}${location.pathname}?${q.toString()}`;
}
async function shareOrCopy(text, url) {
  if (navigator.share) {
    try { await navigator.share({ text, url }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url ? `${text}\n${url}` : text); toast('복사했어요'); }
  catch { prompt('아래 내용을 복사해 주세요', url || text); }
}

const seenKey = () => `aesthetic-seen-${S.token}`;
const seenCount = () => Number(localStorage.getItem(seenKey()) || 0);
const markSeen = () => localStorage.setItem(seenKey(), String(S.d?.revealed.length || 0));

// ── 상태 ──
async function refresh({ quiet = false } = {}) {
  const prev = S.d;
  const prevPartner = S.st?.partner;
  const st = await api.state(S.token);
  S.st = st;
  S.d = derive(st);
  if (quiet && prev) {
    if (!prevPartner && st.partner) toast(`${esc(st.partner.nickname)}님이 들어왔어요`);
    const fresh = S.d.revealed.filter((n) => !prev.revealed.includes(n));
    if (fresh.length) {
      const n = fresh[fresh.length - 1];
      toast(`새 결과가 열렸어요 · <a href="#/r/${n}">보러 가기</a>`, 5000);
    }
  }
  return st;
}

function startSync() {
  S.unsub?.();
  S.unsub = api.subscribe(S.st.couple.id, () => onRemoteChange());
  setInterval(() => { if (document.visibilityState === 'visible') onRemoteChange(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') onRemoteChange(); });
}

async function onRemoteChange() {
  if (!S.token || S.busy) return;
  try {
    const before = JSON.stringify([S.st?.theirs, S.st?.partner, S.st?.photos]);
    await refresh({ quiet: true });
    if (before === JSON.stringify([S.st?.theirs, S.st?.partner, S.st?.photos])) return;
    const r = S.route;
    if (r === 'results' || r === 'taste' || r === 'photos' || r === 'me') route();
    else if (r === 'play') updatePlayStatus();
    updateNavDot();
  } catch { /* 다음 주기에 다시 */ }
}

// ── 레이아웃 ──
const ICONS = {
  play: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="8" height="14"/><rect x="13" y="5" width="8" height="14"/></svg>',
  results: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  taste: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/></svg>',
  photos: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="1"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 4 4 3-3 4 4"/></svg>',
};

function shell(tab, content) {
  const mock = api.mode === 'mock'
    ? `<div class="mock-banner">체험 모드예요. 데이터는 이 브라우저에만 저장돼요. 두 사람을 흉내 내려면
       <a href="${location.pathname}?mock=1&as=${new URLSearchParams(location.search).get('as') === '2' ? '1' : '2'}" target="_blank">다른 사람으로 새 탭 열기</a></div>`
    : '';
  const page = h(`
    <div>
      <header class="top">
        <div class="brand">미감 연습<small>${esc(S.st.me.nickname)} · ${esc(S.st.partner?.nickname || '상대 기다리는 중')}</small></div>
        <a class="icon-btn" href="#/me">설정</a>
      </header>
      ${mock}
      <main class="content"></main>
      <nav class="nav"><div class="nav-inner">
        ${[['play', '고르기'], ['results', '결과'], ['taste', '취향'], ['photos', '사진']].map(([k, label]) =>
          `<a href="#/${k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${ICONS[k]}${label}</a>`).join('')}
      </div></nav>
    </div>`);
  page.querySelector('.content').append(content);
  $app.replaceChildren(page);
  updateNavDot();
  window.scrollTo(0, 0);
}

function updateNavDot() {
  const a = $app.querySelector('.nav a[data-tab="results"]');
  if (!a) return;
  a.querySelector('.dot')?.remove();
  if ((S.d?.revealed.length || 0) > seenCount() && S.route !== 'results') a.append(h('<span class="dot"></span>'));
}

// 미디어 하나를 타일에 비동기로 채운다
async function fill(slot, spec, key, longEdge) {
  try {
    const node = await renderVariant(spec, key, { longEdge });
    slot.replaceChildren(node);
  } catch {
    slot.replaceChildren(h('<div class="tile-loading">사진을 불러오지 못했어요</div>'));
  }
}

// ── 온보딩 ──
function showOnboarding(prefCode = '') {
  S.route = 'onboard';
  const el = h(`
    <div class="onboard">
      <div class="hero-pair"><div style="background:oklch(0.82 0.06 60)"></div><div style="background:oklch(0.8 0.04 230)"></div></div>
      <h1>비슷하지만 조금 다른 두 장,<br>둘은 어느 쪽을 고를까요?</h1>
      <p>사진 색감, 구도, 글씨, 배색을 매번 한 가지씩만 바꿔 보여드려요. 각자 고르고, 둘 다 고르면 결과와 차이를 함께 봐요.</p>
      <div class="tabs"><button data-t="create">방 만들기</button><button data-t="join">코드로 들어가기</button></div>
      <form class="f-create">
        <label class="field"><span>내 닉네임</span><input name="nick" maxlength="20" autocomplete="nickname" required placeholder="예: 태원"></label>
        <div class="error"></div>
        <button class="btn block">방 만들기</button>
      </form>
      <form class="f-join">
        <label class="field"><span>커플 코드 6자리</span><input name="code" class="code-input" maxlength="6" autocomplete="off" required value="${esc(prefCode)}"></label>
        <label class="field"><span>내 닉네임</span><input name="nick" maxlength="20" autocomplete="nickname" required></label>
        <div class="error"></div>
        <button class="btn block">들어가기</button>
      </form>
    </div>`);
  const setTab = (t) => {
    el.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    el.querySelector('.f-create').hidden = t !== 'create';
    el.querySelector('.f-join').hidden = t !== 'join';
  };
  el.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.t)));
  setTab(prefCode ? 'join' : 'create');

  const submit = (form, fn) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    const err = form.querySelector('.error');
    btn.disabled = true; err.textContent = '';
    try {
      const res = await fn(new FormData(form));
      tokens.set(res.token);
      S.token = res.token;
      history.replaceState(null, '', `${location.pathname}${preserveParams()}`);
      await refresh();
      startSync();
      if (form.classList.contains('f-create')) showInvite(); else { location.hash = '#/play'; route(); }
    } catch (ex) {
      err.textContent = errorText(ex);
      btn.disabled = false;
    }
  });
  submit(el.querySelector('.f-create'), (f) => api.createCouple(f.get('nick')));
  submit(el.querySelector('.f-join'), (f) => api.joinCouple(f.get('code'), f.get('nick')));
  $app.replaceChildren(el);
}

function showInvite() {
  S.route = 'invite';
  const code = S.st.couple.code;
  const el = h(`
    <div class="onboard">
      <h1>방을 만들었어요</h1>
      <p>이 코드나 링크를 상대에게 보내 주세요. 상대가 들어오기 전에도 먼저 골라 둘 수 있어요.</p>
      <div style="font-size:40px;letter-spacing:0.25em;font-weight:500;margin:10px 0 24px">${esc(code)}</div>
      <div style="display:grid;gap:10px">
        <button class="btn block ghost" id="share">초대 링크 보내기</button>
        <a class="btn block" href="#/play">바로 시작하기</a>
      </div>
    </div>`);
  el.querySelector('#share').addEventListener('click', () =>
    shareOrCopy(`미감 연습 같이 하자! 코드: ${code}`, inviteLink(code)));
  $app.replaceChildren(el);
}

// ── 고르기 ──
function statusHtml() {
  const d = S.d;
  const parts = [];
  if (!S.st.partner) {
    parts.push(`아직 상대가 들어오지 않았어요. 코드 <b>${esc(S.st.couple.code)}</b> · <button data-act="invite">초대 링크 보내기</button>`);
  } else {
    if (d.partnerAhead.length) parts.push(`${esc(partnerName())}님이 ${d.partnerAhead.length}문제 먼저 골라 두었어요.`);
    if (d.waiting.length) parts.push(`${esc(partnerName())}님의 선택을 기다리는 문제가 ${d.waiting.length}개 있어요.`);
  }
  return parts.map((p) => `<div class="notice">${p}</div>`).join('');
}

function updatePlayStatus() {
  const box = $app.querySelector('.status');
  if (box) { box.innerHTML = statusHtml(); bindStatus(box); }
}
function bindStatus(box) {
  box.querySelector('[data-act="invite"]')?.addEventListener('click', () =>
    shareOrCopy(`미감 연습 같이 하자! 코드: ${S.st.couple.code}`, inviteLink(S.st.couple.code)));
}

async function createQuestion(no) {
  const pool = (await withTimeout(loadPicsumPool(S.st.couple.seed), 7000)) || [];
  const uploads = S.st.photos.map((p) => ({ src: 'upload', path: p.path, w: p.w, h: p.h }));
  const recent = [...S.d.specs.entries()].sort((a, b) => a[0] - b[0]).slice(-3).map(([, s]) => s.axis);
  const spec = generateSpec({ coupleSeed: S.st.couple.seed, no, photoPool: pool, uploads, recent });
  const stored = await api.ensureQuestion(S.token, no, spec);
  S.d.specs.set(no, stored);
  return stored;
}

async function showPlay() {
  S.route = 'play';
  const content = h(`<div class="page"><div class="status"></div><div class="q-area"><div class="empty">문제를 준비하는 중…</div></div></div>`);
  shell('play', content);
  updatePlayStatus();
  const no = S.d.nextNo;
  let spec;
  try {
    spec = S.d.specs.get(no) || await createQuestion(no);
  } catch (e) {
    content.querySelector('.q-area').innerHTML = `<div class="empty">${esc(errorText(e))}<br><br><button class="btn ghost" onclick="location.reload()">다시 시도</button></div>`;
    return;
  }
  if (S.route !== 'play') return;
  S.play = { no, spec, sel: null };
  drawQuestion(content.querySelector('.q-area'));
}

function drawQuestion(area) {
  const { no, spec } = S.play;
  const left = spec.left;
  const right = other(left);
  area.innerHTML = '';
  const el = h(`
    <div>
      <div class="q-head"><span class="q-no">No. ${no}</span><span class="chip">${esc(KINDS[spec.kind]?.label || '')}</span></div>
      <div class="q-prompt">어느 쪽이 더 마음에 드나요?</div>
      <div class="pair side">
        <button class="tile" data-key="${left}" aria-label="A 고르기"><span class="tile-label">A</span><div class="slot"><div class="tile-loading">그리는 중…</div></div></button>
        <button class="tile" data-key="${right}" aria-label="B 고르기"><span class="tile-label">B</span><div class="slot"><div class="tile-loading">그리는 중…</div></div></button>
      </div>
      <div class="compare-row"><button class="btn quiet" data-act="compare">크게 번갈아 보기</button></div>
      <div class="answer-box" hidden>
        <label class="field"><span>왜 이쪽이 좋았나요? (안 적어도 돼요)</span>
          <input name="reason" maxlength="100" placeholder="예: 공기가 더 맑아 보여서"></label>
        <button class="btn block" data-act="submit">이걸로 고를게요</button>
      </div>
    </div>`);
  area.append(el);
  const tiles = [...el.querySelectorAll('.tile')];
  tiles.forEach((t) => {
    fill(t.querySelector('.slot'), spec, t.dataset.key, 1100);
    t.addEventListener('click', () => select(t.dataset.key));
  });
  const select = (key) => {
    S.play.sel = key;
    tiles.forEach((t) => t.classList.toggle('sel', t.dataset.key === key));
    const box = el.querySelector('.answer-box');
    if (box.hidden) { box.hidden = false; box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  };
  el.querySelector('[data-act="compare"]').addEventListener('click', () =>
    openViewer(spec, [left, right], { onPick: select, picked: S.play.sel }));
  el.querySelector('[data-act="submit"]').addEventListener('click', async (e) => {
    if (!S.play.sel) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    S.busy = true;
    try {
      const st = await api.answer(S.token, no, S.play.sel, el.querySelector('input[name="reason"]').value);
      S.st = st;
      S.d = derive(st);
      api.notify(st.couple.id);
      if (S.d.revealed.includes(no)) {
        location.hash = `#/r/${no}?from=play`;
      } else {
        toast(S.st.partner ? `${esc(partnerName())}님이 고르면 결과가 열려요` : '상대가 들어와서 고르면 결과가 열려요');
        showPlay();
      }
    } catch (ex) {
      toast(esc(errorText(ex)));
      btn.disabled = false;
    } finally {
      S.busy = false;
    }
  });
}

// 전체 화면에서 탭할 때마다 두 장을 번갈아 보여 준다 (미세한 차이를 보는 가장 좋은 방법)
function openViewer(spec, order, { onPick, picked, labels } = {}) {
  let i = Math.max(0, order.indexOf(picked));
  const names = labels || ['A', 'B'];
  const v = h(`
    <div class="viewer" role="dialog" aria-label="번갈아 보기">
      <div class="viewer-stage">
        <div class="slot" data-i="0"><div class="tile-loading">그리는 중…</div></div>
        <div class="slot" data-i="1"><div class="tile-loading">그리는 중…</div></div>
      </div>
      <div class="viewer-bar">
        <button class="btn quiet" data-act="close">닫기</button>
        <div style="text-align:center"><div class="viewer-which"></div><div class="viewer-hint">사진을 탭하면 바뀌어요</div></div>
        ${onPick ? '<button class="btn" data-act="pick">이걸로</button>' : '<span style="width:64px"></span>'}
      </div>
    </div>`);
  const slots = [...v.querySelectorAll('.slot')];
  slots.forEach((s, k) => fill(s, spec, order[k], 1600));
  const show = () => {
    slots.forEach((s, k) => s.classList.toggle('hidden', k !== i));
    v.querySelector('.viewer-which').textContent = names[i];
  };
  show();
  v.querySelector('.viewer-stage').addEventListener('click', () => { i = 1 - i; show(); });
  const close = () => { v.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === ' ' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); i = 1 - i; show(); }
  };
  document.addEventListener('keydown', onKey);
  v.querySelector('[data-act="close"]').addEventListener('click', close);
  v.querySelector('[data-act="pick"]')?.addEventListener('click', () => { onPick(order[i]); close(); });
  document.body.append(v);
}

// ── 결과 상세 ──
function showResult(no, fromPlay) {
  S.route = 'result';
  const spec = S.d.specs.get(no);
  const me = S.d.mine.get(no);
  const them = S.d.theirs.get(no);
  if (!spec || !me || !them?.choice) { location.hash = '#/results'; return; }
  const ax = AXES[spec.axis];
  const same = me.choice === them.choice;
  const left = spec.left;
  const right = other(left);
  const tile = (key, label) => {
    const pole = ax[poleOf(key)];
    const badges = [me.choice === key ? '<span class="badge me">나</span>' : '',
      them.choice === key ? `<span class="badge them">${esc(partnerName())}</span>` : ''].join('');
    const detail = variantDetail(spec, key);
    return `<div>
      <div class="tile" data-key="${key}"><span class="tile-label">${label}</span><span class="badges">${badges}</span>
        <div class="slot"><div class="tile-loading">그리는 중…</div></div></div>
      <div class="pole"><b>${esc(pole.name)}</b><span>${esc(detail)}</span></div>
    </div>`;
  };
  const reason = (who, a, cls) => (a.reason
    ? `<div class="reason ${cls}"><small>${esc(who)}</small>${esc(a.reason)}</div>` : '');
  const content = h(`
    <div class="page reveal">
      <div class="q-head"><span class="q-no">No. ${no} · ${esc(ax.label)}</span><span class="chip">${esc(KINDS[spec.kind].label)}</span></div>
      <div class="match-line">${same ? '둘 다 같은 쪽을 골랐어요' : '서로 다른 쪽을 골랐어요'}</div>
      <div class="pair side">${tile(left, 'A')}${tile(right, 'B')}</div>
      <div class="compare-row"><button class="btn quiet" data-act="compare">크게 번갈아 보기</button></div>
      <div class="reasons">${reason('나', me, '')}${reason(partnerName(), them, 'them')}</div>
      <div class="explain">
        <h4>무엇이 달랐나</h4>
        <p>${esc(ax.about)}</p>
        <dl>
          <dt>${esc(ax.lo.name)}</dt><dd>${esc(ax.lo.feel)}</dd>
          <dt>${esc(ax.hi.name)}</dt><dd>${esc(ax.hi.feel)}</dd>
        </dl>
        <h4>언제 어울리나</h4>
        <p>${esc(ax.tip)}</p>
        ${same ? '' : `<p class="muted">정답은 없어요. 서로 왜 그쪽이 좋았는지 이야기해 보면 상대의 눈을 빌려 볼 수 있어요.</p>`}
      </div>
      <div class="next-row">
        ${fromPlay ? '<a class="btn block" href="#/play">다음 문제</a>' : ''}
        <a class="btn block ${fromPlay ? 'quiet' : 'ghost'}" href="#/results">결과 목록</a>
      </div>
    </div>`);
  shell(fromPlay ? 'play' : 'results', content);
  content.querySelectorAll('.tile').forEach((t) => fill(t.querySelector('.slot'), spec, t.dataset.key, 1100));
  content.querySelector('[data-act="compare"]').addEventListener('click', () =>
    openViewer(spec, [left, right], { labels: [`A · ${ax[poleOf(left)].name}`, `B · ${ax[poleOf(right)].name}`] }));
}

// ── 결과 목록 ──
function showResults() {
  S.route = 'results';
  const d = S.d;
  const list = [...d.revealed].reverse();
  const waitingNote = d.waiting.length
    ? `<div class="notice">${esc(partnerName())}님의 선택을 기다리는 문제 ${d.waiting.length}개는 둘 다 고르면 여기에 나와요.</div>` : '';
  const content = h(`
    <div class="page">
      <div class="h1">결과</div>
      <div class="muted">둘 다 고른 문제 ${list.length}개</div>
      ${waitingNote}
      <div class="list">${list.length ? '' : '<div class="empty">아직 둘 다 고른 문제가 없어요.</div>'}</div>
    </div>`);
  const box = content.querySelector('.list');
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const n = Number(e.target.dataset.no);
      const spec = d.specs.get(n);
      e.target.querySelectorAll('.th').forEach((th) => fill(th, spec, th.dataset.key, 320));
    }
  }, { rootMargin: '200px' });
  for (const n of list) {
    const spec = d.specs.get(n);
    const me = d.mine.get(n).choice;
    const them = d.theirs.get(n).choice;
    const ax = AXES[spec.axis];
    const th = (key) => `<div class="th ${me === key ? 'picked-me' : ''} ${them === key ? 'picked-them' : ''}" data-key="${key}"></div>`;
    const row = h(`
      <a class="row" href="#/r/${n}" data-no="${n}">
        <div class="row-thumbs">${th(spec.left)}${th(other(spec.left))}</div>
        <div><div class="row-title">No. ${n} · ${esc(ax?.label || '')}</div><div class="row-sub">${esc(KINDS[spec.kind]?.label || '')}</div></div>
        <div class="row-mark ${me === them ? 'same' : ''}">${me === them ? '같은 선택' : '다른 선택'}</div>
      </a>`);
    box.append(row);
    io.observe(row);
  }
  shell('results', content);
  markSeen();
  updateNavDot();
}

// ── 취향 ──
function showTaste() {
  S.route = 'taste';
  const stats = tasteStats(S.st, S.d);
  const pName = partnerName();
  const rate = stats.total ? Math.round((stats.same / stats.total) * 100) : null;
  const kindBars = Object.entries(stats.byKind).map(([k, v]) => {
    const r = v.n ? Math.round((v.same / v.n) * 100) : 0;
    return `<div class="kind-bar"><span>${esc(KINDS[k].short)}</span><div class="track"><div class="fill" style="width:${r}%"></div></div>
      <span class="num">${v.n ? `${r}% · ${v.n}` : '-'}</span></div>`;
  }).join('');
  const insightHtml = (who, label) => {
    const list = insights(stats, who);
    if (!list.length) return '';
    return `<div class="insight"><small>${esc(label)}의 뚜렷한 취향</small>${list.map((x) =>
      `${esc(x.label)}: <b>${esc(x.name)}</b> (${x.k}/${x.n})`).join('<br>')}</div>`;
  };
  const groups = Object.keys(KINDS).map((kind) => {
    const rows = Object.entries(stats.axes).filter(([axis]) => AXES[axis].kind === kind).map(([axis, v]) => {
      const ax = AXES[axis];
      const dot = (c, cls) => {
        const n = c.lo + c.hi;
        if (!n) return '';
        return `<span class="axis-dot ${cls}" style="left:${(c.hi / n) * 100}%" title="${n}번 중 ${c.hi}번"></span>`;
      };
      const cnt = (c) => c.lo + c.hi;
      return `<div class="axis">
        <div class="axis-name">${esc(ax.label)}</div>
        <div class="axis-ends"><span>${esc(ax.lo.name)}</span><span>${esc(ax.hi.name)}</span></div>
        <div class="axis-track">${dot(v.them, 'them')}${dot(v.me, 'me')}</div>
        <div class="axis-count">나 ${cnt(v.me)}번 · ${esc(pName)} ${cnt(v.them)}번</div>
      </div>`;
    }).join('');
    return rows ? `<div class="axis-group"><h3>${esc(KINDS[kind].label)}</h3>${rows}</div>` : '';
  }).join('');
  const content = h(`
    <div class="page">
      <div class="h1">취향</div>
      ${rate === null
        ? `<div class="empty">둘 다 고른 문제가 쌓이면<br>두 사람의 취향이 여기에 보여요.</div>`
        : `<div class="big-stat"><b>${rate}%</b><span class="muted">${stats.total}문제 중 ${stats.same}문제를 같은 쪽으로 골랐어요</span></div>
           <div class="kind-bars">${kindBars}</div>`}
      <div class="insights">${insightHtml('me', '나')}${insightHtml('them', pName)}</div>
      ${groups ? `<div class="legend"><span><i style="background:var(--me)"></i>나</span><span><i style="background:var(--them)"></i>${esc(pName)}</span>
        <span class="muted">점이 가운데서 멀수록 한쪽을 자주 고른 거예요</span></div>${groups}` : ''}
    </div>`);
  shell('taste', content);
}

// ── 사진 ──
function showPhotos() {
  S.route = 'photos';
  const content = h(`
    <div class="page">
      <div class="h1">우리 사진</div>
      <p class="muted">올린 사진은 무료 사진과 섞여서 색감·구도 문제로 나와요. 사진은 긴 변 1600px로 줄여서 저장되고, 주소를 아는 사람만 볼 수 있어요.</p>
      <label class="btn block upload-label">사진 올리기<input type="file" accept="image/*" multiple></label>
      <div class="error"></div>
      <div class="photo-grid"></div>
      ${S.st.photos.length ? '' : '<div class="empty">아직 올린 사진이 없어요.</div>'}
    </div>`);
  const grid = content.querySelector('.photo-grid');
  for (const p of [...S.st.photos].reverse()) {
    const cell = h(`<div class="ph"><img loading="lazy" alt=""><button class="del" aria-label="사진 빼기">×</button></div>`);
    cell.querySelector('img').src = api.photoUrl(p.path);
    cell.querySelector('.del').addEventListener('click', async () => {
      if (!confirm('이 사진을 앞으로 나올 문제에서 뺄까요? 이미 나온 문제에는 그대로 남아요.')) return;
      try { S.st = await api.hidePhoto(S.token, p.id); S.d = derive(S.st); showPhotos(); } catch (e) { toast(esc(errorText(e))); }
    });
    grid.append(cell);
  }
  const input = content.querySelector('input[type="file"]');
  input.addEventListener('change', async () => {
    const files = [...input.files];
    if (!files.length) return;
    const err = content.querySelector('.error');
    err.textContent = '';
    let ok = 0;
    for (const [i, f] of files.entries()) {
      toast(`올리는 중… ${i + 1}/${files.length}`, 60000);
      try {
        const { blob, w, h: hh } = await prepareUpload(f);
        S.st = await api.uploadPhoto(S.token, S.st.couple.id, blob, w, hh);
        ok++;
      } catch (e) { err.textContent = errorText(e); }
    }
    S.d = derive(S.st);
    api.notify(S.st.couple.id);
    toast(`${ok}장을 올렸어요`);
    showPhotos();
  });
  shell('photos', content);
}

// ── 설정 ──
function showMe() {
  S.route = 'me';
  const code = S.st.couple.code;
  const content = h(`
    <div class="page">
      <div class="h1">설정</div>
      <form class="f-nick">
        <label class="field"><span>내 닉네임</span><input name="nick" maxlength="20" value="${esc(S.st.me.nickname)}"></label>
        <button class="btn ghost">닉네임 바꾸기</button>
      </form>
      <hr class="sep">
      <div class="muted">커플 코드</div>
      <div style="font-size:28px;letter-spacing:0.25em;font-weight:500;margin:4px 0 12px">${esc(code)}</div>
      ${S.st.partner ? `<p class="muted">${esc(S.st.partner.nickname)}님과 연결되어 있어요.</p>`
        : '<button class="btn block ghost" data-act="invite">초대 링크 보내기</button>'}
      <hr class="sep">
      <div class="muted" style="margin-bottom:10px">휴대폰을 바꾸거나 다른 기기에서도 쓰려면, 아래 링크를 그 기기에서 열어 주세요. 이 링크를 가진 사람은 내 계정으로 들어올 수 있으니 다른 사람에게 보내지 마세요.</div>
      <button class="btn block quiet" data-act="move">내 기기 옮기기 링크 복사</button>
      <hr class="sep">
      <button class="btn block quiet" data-act="logout">이 기기에서 나가기</button>
    </div>`);
  content.querySelector('.f-nick').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { S.st = await api.rename(S.token, new FormData(e.target).get('nick')); S.d = derive(S.st); api.notify(S.st.couple.id); toast('바꿨어요'); showMe(); }
    catch (ex) { toast(esc(errorText(ex))); }
  });
  content.querySelector('[data-act="invite"]')?.addEventListener('click', () =>
    shareOrCopy(`미감 연습 같이 하자! 코드: ${code}`, inviteLink(code)));
  content.querySelector('[data-act="move"]').addEventListener('click', async () => {
    const q = new URLSearchParams(preserveParams());
    q.set('t', S.token);
    const url = `${location.origin}${location.pathname}?${q.toString()}`;
    try { await navigator.clipboard.writeText(url); toast('복사했어요. 다른 사람에게는 보내지 마세요'); }
    catch { prompt('이 링크를 새 기기에서 열어 주세요', url); }
  });
  content.querySelector('[data-act="logout"]').addEventListener('click', () => {
    if (!confirm('이 기기에서 나갈까요? 방이 이미 두 사람이면 다시 들어올 수 없으니, 먼저 "기기 옮기기 링크"를 저장해 두세요.')) return;
    tokens.clear();
    S.unsub?.();
    location.hash = '';
    location.reload();
  });
  shell('play', content);
  $app.querySelector('.nav a.on')?.classList.remove('on');
}

// ── 라우터 ──
function route() {
  if (!S.token) return showOnboarding(new URLSearchParams(location.search).get('code') || '');
  const hash = location.hash.replace(/^#\/?/, '');
  const [path, query] = hash.split('?');
  const parts = path.split('/');
  switch (parts[0]) {
    case 'results': return showResults();
    case 'r': return showResult(Number(parts[1]), (query || '').includes('from=play'));
    case 'taste': return showTaste();
    case 'photos': return showPhotos();
    case 'me': return showMe();
    default: return showPlay();
  }
}

async function boot() {
  const q = new URLSearchParams(location.search);
  if (q.get('t')) {
    tokens.set(q.get('t'));
    history.replaceState(null, '', `${location.pathname}${preserveParams()}${location.hash}`);
  }
  S.token = tokens.get();
  if (S.token) {
    try {
      await refresh();
      startSync();
      if (q.get('code') && q.get('code') !== S.st.couple.code) toast('이미 다른 방에 들어가 있어요. 설정에서 나간 뒤 들어가 주세요.', 5000);
    } catch (e) {
      if (String(e?.message).includes('invalid_token')) { tokens.clear(); S.token = null; }
      else {
        $app.innerHTML = `<div class="empty">${esc(errorText(e))}<br><br><button class="btn ghost" onclick="location.reload()">다시 시도</button></div>`;
        return;
      }
    }
  }
  window.addEventListener('hashchange', route);
  route();
}

boot();
