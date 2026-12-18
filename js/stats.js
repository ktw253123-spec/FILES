// 서버 상태에서 화면에 필요한 값을 계산한다.
import { AXES, KINDS } from './axes.js';

export const poleOf = (choice) => (choice === 'a' ? 'lo' : 'hi');

export function derive(st) {
  const specs = new Map(st.questions.map((q) => [q.no, q.spec]));
  const mine = new Map(st.mine.map((a) => [a.no, a]));
  const theirs = new Map(st.theirs.map((a) => [a.no, a]));
  const revealed = [...mine.keys()].filter((n) => theirs.get(n)?.choice).sort((a, b) => a - b);
  const waiting = [...mine.keys()].filter((n) => !theirs.has(n));
  const partnerAhead = [...theirs.keys()].filter((n) => !mine.has(n));
  let nextNo = 1;
  while (mine.has(nextNo)) nextNo++;
  return { specs, mine, theirs, revealed, waiting, partnerAhead, nextNo };
}

export function tasteStats(st, d) {
  const byKind = {};
  for (const k of Object.keys(KINDS)) byKind[k] = { n: 0, same: 0 };
  let same = 0;
  for (const n of d.revealed) {
    const spec = d.specs.get(n);
    const s = d.mine.get(n).choice === d.theirs.get(n).choice;
    if (s) same++;
    if (byKind[spec.kind]) { byKind[spec.kind].n++; if (s) byKind[spec.kind].same++; }
  }
  // 축별: 나는 내가 고른 전부, 상대는 공개된 것만
  const axes = {};
  const bump = (axis, who, choice) => {
    axes[axis] ??= { me: { lo: 0, hi: 0 }, them: { lo: 0, hi: 0 } };
    axes[axis][who][poleOf(choice)]++;
  };
  for (const [n, a] of d.mine) { const s = d.specs.get(n); if (s && AXES[s.axis]) bump(s.axis, 'me', a.choice); }
  for (const n of d.revealed) { const s = d.specs.get(n); if (s && AXES[s.axis]) bump(s.axis, 'them', d.theirs.get(n).choice); }
  return { total: d.revealed.length, same, byKind, axes };
}

// 가장 뚜렷한 취향 몇 개를 문장으로
export function insights(stats, who, minN = 2, limit = 3) {
  const out = [];
  for (const [axis, v] of Object.entries(stats.axes)) {
    const c = v[who];
    const n = c.lo + c.hi;
    if (n < minN) continue;
    const share = c.hi / n;
    const lean = Math.abs(share - 0.5);
    if (lean < 0.2) continue;
    const pole = share > 0.5 ? 'hi' : 'lo';
    out.push({ axis, pole, n, k: pole === 'hi' ? c.hi : c.lo, lean, name: AXES[axis][pole].name, label: AXES[axis].label });
  }
  return out.sort((a, b) => b.lean - a.lean || b.n - a.n).slice(0, limit);
}
