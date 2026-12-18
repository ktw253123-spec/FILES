// 서버 연결. 실제 Supabase와, 서버 없이 한 브라우저에서 체험하는 목업(?mock=1)이 같은 인터페이스를 가진다.
import { SUPABASE_URL, SUPABASE_KEY, PHOTO_BUCKET } from './config.js';

export const ERROR_TEXT = {
  invalid_token: '이 기기의 로그인 정보가 만료됐어요. 다시 들어와 주세요.',
  no_couple: '그 코드의 방을 찾지 못했어요. 코드를 다시 확인해 주세요.',
  couple_full: '이미 두 사람이 들어와 있는 방이에요.',
  bad_nickname: '닉네임은 1~20자로 정해 주세요.',
  too_many_photos: '사진은 300장까지 올릴 수 있어요.',
};

export function errorText(e) {
  const msg = String(e?.message || e || '');
  for (const k of Object.keys(ERROR_TEXT)) if (msg.includes(k)) return ERROR_TEXT[k];
  if (/fetch|network|Failed/i.test(msg)) return '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.';
  return '문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
}

const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

// ── Supabase ──
function supabaseBackend() {
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const rpc = async (fn, args) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  };
  let channel = null;
  return {
    mode: 'live',
    createCouple: (nickname) => rpc('aesthetic_create_couple', { p_nickname: nickname }),
    joinCouple: (code, nickname) => rpc('aesthetic_join_couple', { p_code: code, p_nickname: nickname }),
    state: (token) => rpc('aesthetic_state', { p_token: token }),
    ensureQuestion: (token, no, spec) => rpc('aesthetic_ensure_question', { p_token: token, p_no: no, p_spec: spec }),
    answer: (token, no, choice, reason) => rpc('aesthetic_answer', { p_token: token, p_no: no, p_choice: choice, p_reason: reason || null }),
    rename: (token, nickname) => rpc('aesthetic_rename', { p_token: token, p_nickname: nickname }),
    hidePhoto: (token, id) => rpc('aesthetic_hide_photo', { p_token: token, p_id: id }),
    async uploadPhoto(token, coupleId, blob, w, h) {
      const path = `${coupleId}/${uuid()}.jpg`;
      const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (error) throw new Error(error.message);
      return rpc('aesthetic_add_photo', { p_token: token, p_path: path, p_w: w, p_h: h });
    },
    photoUrl: (path) => sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl,
    subscribe(coupleId, onEvent) {
      if (channel) sb.removeChannel(channel);
      channel = sb.channel(`aesthetic-${coupleId}`, { config: { broadcast: { self: false } } });
      channel.on('broadcast', { event: 'changed' }, () => onEvent()).subscribe();
      return () => { if (channel) sb.removeChannel(channel); channel = null; };
    },
    notify() {
      if (channel) channel.send({ type: 'broadcast', event: 'changed', payload: {} }).catch(() => {});
    },
  };
}

// ── 목업: localStorage에 저장하고 BroadcastChannel로 탭끼리 알린다 ──
function mockBackend() {
  const KEY = 'aesthetic-mock-db';
  const load = () => JSON.parse(localStorage.getItem(KEY) || '{"couples":[],"members":[],"questions":[],"answers":[],"photos":[]}');
  const save = (db) => localStorage.setItem(KEY, JSON.stringify(db));
  const fail = (code) => { throw new Error(code); };
  const delay = () => new Promise((r) => setTimeout(r, 120));
  const memberOf = (db, token) => db.members.find((m) => m.token === token) || fail('invalid_token');
  const nick = (n) => { n = String(n || '').trim(); if (n.length < 1 || n.length > 20) fail('bad_nickname'); return n; };
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('aesthetic-mock') : null;

  function state(db, token) {
    const me = memberOf(db, token);
    const cp = db.couples.find((c) => c.id === me.couple_id);
    const pt = db.members.find((m) => m.couple_id === cp.id && m.id !== me.id);
    const mineNos = new Set(db.answers.filter((a) => a.member_id === me.id).map((a) => a.no));
    return {
      me: { id: me.id, nickname: me.nickname },
      partner: pt ? { id: pt.id, nickname: pt.nickname } : null,
      couple: { id: cp.id, code: cp.code, seed: cp.seed },
      questions: db.questions.filter((q) => q.couple_id === cp.id).sort((a, b) => a.no - b.no).map((q) => ({ no: q.no, spec: q.spec })),
      mine: db.answers.filter((a) => a.member_id === me.id).sort((a, b) => a.no - b.no)
        .map(({ no, choice, reason, at }) => ({ no, choice, reason, at })),
      theirs: db.answers.filter((a) => a.couple_id === cp.id && a.member_id !== me.id).sort((a, b) => a.no - b.no)
        .map(({ no, choice, reason, at }) => (mineNos.has(no) ? { no, choice, reason, at } : { no })),
      photos: db.photos.filter((p) => p.couple_id === cp.id && p.active)
        .map((p) => ({ id: p.id, path: p.path, w: p.w, h: p.h, by: p.member_id })),
    };
  }
  const newCode = (db) => {
    const al = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let c;
    do { c = Array.from({ length: 6 }, () => al[Math.floor(Math.random() * al.length)]).join(''); }
    while (db.couples.some((x) => x.code === c));
    return c;
  };

  return {
    mode: 'mock',
    async createCouple(nickname) {
      await delay();
      const db = load();
      const cp = { id: uuid(), code: newCode(db), seed: Math.floor(Math.random() * 2147483647) };
      const m = { id: uuid(), couple_id: cp.id, nickname: nick(nickname), token: uuid() };
      db.couples.push(cp); db.members.push(m); save(db);
      return { token: m.token, code: cp.code };
    },
    async joinCouple(code, nickname) {
      await delay();
      const db = load();
      const cp = db.couples.find((c) => c.code === String(code || '').trim().toUpperCase()) || fail('no_couple');
      if (db.members.filter((m) => m.couple_id === cp.id).length >= 2) fail('couple_full');
      const m = { id: uuid(), couple_id: cp.id, nickname: nick(nickname), token: uuid() };
      db.members.push(m); save(db);
      return { token: m.token, code: cp.code };
    },
    async state(token) { await delay(); return state(load(), token); },
    async ensureQuestion(token, no, spec) {
      await delay();
      const db = load();
      const me = memberOf(db, token);
      const ex = db.questions.find((q) => q.couple_id === me.couple_id && q.no === no);
      if (ex) return ex.spec;
      const mx = Math.max(0, ...db.questions.filter((q) => q.couple_id === me.couple_id).map((q) => q.no));
      if (no !== mx + 1) fail('bad_question_no');
      db.questions.push({ couple_id: me.couple_id, no, spec }); save(db);
      return spec;
    },
    async answer(token, no, choice, reason) {
      await delay();
      const db = load();
      const me = memberOf(db, token);
      if (!db.answers.some((a) => a.member_id === me.id && a.no === no)) {
        db.answers.push({ couple_id: me.couple_id, member_id: me.id, no, choice,
          reason: String(reason || '').trim().slice(0, 100) || null, at: new Date().toISOString() });
        save(db);
      }
      return state(db, token);
    },
    async rename(token, nickname) {
      const db = load();
      memberOf(db, token).nickname = nick(nickname); save(db);
      return state(db, token);
    },
    async hidePhoto(token, id) {
      const db = load();
      const me = memberOf(db, token);
      const p = db.photos.find((x) => x.id === id && x.couple_id === me.couple_id);
      if (p) p.active = false;
      save(db);
      return state(db, token);
    },
    async uploadPhoto(token, coupleId, blob, w, h) {
      const dataUrl = await new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.readAsDataURL(blob); });
      const db = load();
      const me = memberOf(db, token);
      const path = `${coupleId}/${uuid()}.jpg`;
      localStorage.setItem(`aesthetic-mock-photo:${path}`, dataUrl);
      db.photos.push({ id: uuid(), couple_id: me.couple_id, member_id: me.id, path, w, h, active: true });
      save(db);
      return state(db, token);
    },
    photoUrl: (path) => localStorage.getItem(`aesthetic-mock-photo:${path}`) || '',
    subscribe(coupleId, onEvent) {
      const h = (e) => { if (e.data === coupleId) onEvent(); };
      bc?.addEventListener('message', h);
      return () => bc?.removeEventListener('message', h);
    },
    notify(coupleId) { bc?.postMessage(coupleId); },
  };
}

export function createBackend() {
  const q = new URLSearchParams(location.search);
  return q.has('mock') ? mockBackend() : supabaseBackend();
}

// 기기에 저장되는 토큰. 목업에서는 ?as=1, ?as=2로 한 브라우저에서 두 사람을 흉내 낸다.
export function tokenStore(mode) {
  const q = new URLSearchParams(location.search);
  const key = mode === 'mock' ? `aesthetic-mock-token-${q.get('as') || '1'}` : 'aesthetic-token';
  return {
    get: () => localStorage.getItem(key),
    set: (t) => localStorage.setItem(key, t),
    clear: () => localStorage.removeItem(key),
  };
}
