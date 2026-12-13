// ---------------------------------------------------------------------------
// Прокрутка коммитов с авторством.
//
// Разница «закладка → HEAD» одним куском смешала бы правки соавтора с моими:
// я мог поправить заметку и отправить её между его коммитами. Поэтому текст
// прокручивается коммит за коммитом. Вставки чужих коммитов запоминаются как
// диапазоны, их удаления — как метки с удалённым текстом; мои коммиты только
// сдвигают уже найденное. В конце то же делается для рабочей копии (мои ещё не
// отправленные правки), и диапазоны ложатся ровно на текст в редакторе.
// ---------------------------------------------------------------------------

import { diffText, Op, wordCount } from "./diff";

export interface CommitInfo {
  hash: string;
  author: string;
  email: string;
  /** Unix-время в секундах. */
  time: number;
  subject: string;
  foreign: boolean;
}

export interface InsertRange {
  from: number;
  to: number;
  commit: CommitInfo;
}

export interface DeletionMark {
  /** Позиция в текущем тексте, где стоял удалённый текст. */
  at: number;
  text: string;
  commit: CommitInfo;
}

export interface Tracked {
  text: string;
  inserts: InsertRange[];
  deletions: DeletionMark[];
}

export function initial(text: string): Tracked {
  return { text, inserts: [], deletions: [] };
}

interface Seg {
  kind: Op["kind"];
  aFrom: number;
  aTo: number;
  bFrom: number;
  bTo: number;
}

export function segments(ops: Op[]): Seg[] {
  const segs: Seg[] = [];
  let a = 0;
  let b = 0;
  for (const op of ops) {
    const n = op.text.length;
    if (op.kind === "eq") {
      segs.push({ kind: "eq", aFrom: a, aTo: a + n, bFrom: b, bTo: b + n });
      a += n;
      b += n;
    } else if (op.kind === "del") {
      segs.push({ kind: "del", aFrom: a, aTo: a + n, bFrom: b, bTo: b });
      a += n;
    } else {
      segs.push({ kind: "ins", aFrom: a, aTo: a, bFrom: b, bTo: b + n });
      b += n;
    }
  }
  return segs;
}

/**
 * Позиция в старом тексте → в новом. Внутри удалённого — место удаления.
 * На месте вставки assoc < 0 оставляет позицию перед вставленным, > 0 — после.
 */
export function mapPos(segs: Seg[], p: number, assoc: -1 | 1 = -1): number {
  for (const s of segs) {
    if (s.kind === "ins") {
      if (s.aFrom === p && assoc < 0) return s.bFrom;
      continue;
    }
    if (p >= s.aFrom && p < s.aTo) return s.kind === "eq" ? s.bFrom + (p - s.aFrom) : s.bFrom;
  }
  return segs.length ? segs[segs.length - 1].bTo : 0;
}

/** Куски старого диапазона, дожившие до нового текста. */
function mapRange(segs: Seg[], from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  for (const s of segs) {
    if (s.kind !== "eq") continue;
    const lo = Math.max(from, s.aFrom);
    const hi = Math.min(to, s.aTo);
    if (lo >= hi) continue;
    const piece: [number, number] = [s.bFrom + lo - s.aFrom, s.bFrom + hi - s.aFrom];
    const last = out[out.length - 1];
    if (last && last[1] === piece[0]) last[1] = piece[1];
    else out.push(piece);
  }
  return out;
}

/** Части [from, to), не занятые чужими вставками: их удаление — новость. */
function outsideInserts(from: number, to: number, inserts: InsertRange[]): [number, number][] {
  let pieces: [number, number][] = [[from, to]];
  for (const r of inserts) {
    pieces = pieces.flatMap(([f, t]): [number, number][] => {
      if (r.to <= f || r.from >= t) return [[f, t]];
      const out: [number, number][] = [];
      if (r.from > f) out.push([f, r.from]);
      if (r.to < t) out.push([r.to, t]);
      return out;
    });
  }
  return pieces;
}

function normalize(t: Tracked): Tracked {
  const inserts = t.inserts.filter((r) => r.to > r.from).sort((a, b) => a.from - b.from);
  const merged: InsertRange[] = [];
  for (const r of inserts) {
    const last = merged[merged.length - 1];
    if (last && last.commit.hash === r.commit.hash && r.from <= last.to) last.to = Math.max(last.to, r.to);
    else merged.push({ ...r });
  }
  // Сортировка устойчивая: на одном месте старое удаление идёт раньше нового.
  const deletions = t.deletions.filter((d) => d.text).sort((a, b) => a.at - b.at);
  return { text: t.text, inserts: merged, deletions };
}

/**
 * Следующая версия текста. `commit` — чей это шаг; null или свой — правки
 * только сдвигают уже найденное, чужой — добавляет вставки и удаления.
 */
export function apply(state: Tracked, next: string, commit: CommitInfo | null): Tracked {
  if (state.text === next) return state;
  const segs = segments(diffText(state.text, next));
  const inserts: InsertRange[] = [];
  for (const r of state.inserts) {
    for (const [from, to] of mapRange(segs, r.from, r.to)) inserts.push({ from, to, commit: r.commit });
  }
  const deletions: DeletionMark[] = state.deletions.map((d) => ({ ...d, at: mapPos(segs, d.at, -1) }));
  if (commit?.foreign) {
    for (const s of segs) {
      if (s.kind === "ins") inserts.push({ from: s.bFrom, to: s.bTo, commit });
      if (s.kind === "del") {
        const text = outsideInserts(s.aFrom, s.aTo, state.inserts)
          .map(([f, t]) => state.text.slice(f, t))
          .join("");
        if (text) deletions.push({ at: s.bFrom, text, commit });
      }
    }
  }
  return normalize({ text: next, inserts, deletions });
}

// ---------------------------------------------------------------------------
// Правки для человека: вставка и удаление на одном месте — одна «замена».
// ---------------------------------------------------------------------------

export type ChangeKind = "insert" | "delete" | "replace" | "paragraph-insert" | "item-insert" | "paragraph-delete";

export interface ChangeGroup {
  from: number;
  to: number;
  inserted: string;
  deleted: string;
  /** Последний коммит, тронувший это место. */
  commit: CommitInfo;
  kind: ChangeKind;
}

/** Удаления только из пробелов не показываем: читать их нечего. */
export function visibleDeletion(d: DeletionMark): boolean {
  return /\S/.test(d.text);
}

function kindOf(inserted: string, deleted: string): ChangeKind {
  if (inserted && /\S/.test(deleted)) return "replace";
  if (inserted) {
    if (!inserted.includes("\n")) return "insert";
    return /^\s*([-*+]|\d+[.)])\s/.test(inserted) ? "item-insert" : "paragraph-insert";
  }
  return deleted.includes("\n") ? "paragraph-delete" : "delete";
}

export function groups(t: Tracked): ChangeGroup[] {
  type Item = { from: number; to: number; ins?: InsertRange; del?: DeletionMark };
  const items: Item[] = [
    ...t.inserts.map((ins): Item => ({ from: ins.from, to: ins.to, ins })),
    ...t.deletions.filter(visibleDeletion).map((del): Item => ({ from: del.at, to: del.at, del })),
  ].sort((a, b) => a.from - b.from || (a.del ? -1 : 1));

  type Draft = ChangeGroup & { latest: number };
  const out: Draft[] = [];
  let cur: Draft | null = null;
  for (const item of items) {
    const commit = (item.ins ?? item.del)!.commit;
    if (cur && item.from <= cur.to) {
      cur.to = Math.max(cur.to, item.to);
      if (item.ins) cur.inserted += t.text.slice(item.ins.from, item.ins.to);
      if (item.del) cur.deleted += item.del.text;
      if (commit.time >= cur.latest) {
        cur.commit = commit;
        cur.latest = commit.time;
      }
      continue;
    }
    if (cur) out.push(cur);
    cur = {
      from: item.from,
      to: item.to,
      inserted: item.ins ? t.text.slice(item.ins.from, item.ins.to) : "",
      deleted: item.del ? item.del.text : "",
      commit,
      kind: "insert",
      latest: commit.time,
    };
  }
  if (cur) out.push(cur);
  return out.map(({ latest: _latest, ...g }) => ({ ...g, kind: kindOf(g.inserted, g.deleted) }));
}

export { wordCount };
