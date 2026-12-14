// ---------------------------------------------------------------------------
// Пословное сравнение двух версий текста.
//
// Абзац в заметке — одна длинная строка, поэтому построчный diff показал бы
// правку в одно слово как переписанный абзац. Сначала ищем изменённые строки
// (это быстро и на 20 000 строк), потом внутри изменённых кусков сравниваем по
// словам. Результат — последовательность операций над символами.
// ---------------------------------------------------------------------------

import { diffArrays } from "diff";

export type OpKind = "eq" | "ins" | "del";

export interface Op {
  kind: OpKind;
  text: string;
}

// Слово, пробельный промежуток или одиночный знак.
const TOKEN = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

export function tokenize(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

/** Строки вместе с переводом строки — чтобы склейка давала исходный текст. */
export function splitLines(text: string): string[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g);
  return lines ?? [];
}

function push(ops: Op[], kind: OpKind, text: string) {
  if (!text) return;
  const last = ops[ops.length - 1];
  if (last && last.kind === kind) last.text += text;
  else ops.push({ kind, text });
}

/**
 * Внутри изменённого куска удалённое и вставленное идут парами «было → стало».
 * Короткое совпадение между двумя правками (пробел, запятая) дробит одну
 * замену на несколько — склеиваем такие куски в одну.
 */
function cleanup(raw: Op[]): Op[] {
  const ops = raw.map((op) => ({ ...op }));
  // Совпадение, которое короче правок по обе стороны (пробел, запятая,
  // «a» в «once a day» → «a few times a week»), дробит одну замену на
  // несколько — растворяем его в соседях (идея semantic cleanup из
  // diff-match-patch). Переводы строк не трогаем: это границы абзацев.
  const changeLen = (from: number, step: 1 | -1) => {
    let n = 0;
    for (let j = from; j >= 0 && j < ops.length && ops[j].kind !== "eq"; j += step) n = Math.max(n, ops[j].text.length);
    return n;
  };
  for (let i = 1; i < ops.length - 1; i++) {
    const op = ops[i];
    if (op.kind !== "eq" || op.text.includes("\n")) continue;
    if (ops[i - 1].kind === "eq" || ops[i + 1].kind === "eq") continue;
    const short = /^[\s\p{P}]{1,2}$/u.test(op.text) || op.text.length <= Math.min(changeLen(i - 1, -1), changeLen(i + 1, 1));
    if (short) {
      ops.splice(i, 1, { kind: "del", text: op.text }, { kind: "ins", text: op.text });
      i++;
    }
  }
  // Каждый промежуток между совпадениями — одно «удалено» и одно «вставлено».
  const out: Op[] = [];
  let del = "";
  let ins = "";
  const flush = () => {
    push(out, "del", del);
    push(out, "ins", ins);
    del = "";
    ins = "";
  };
  for (const op of ops) {
    if (op.kind === "eq") {
      flush();
      push(out, "eq", op.text);
    } else if (op.kind === "del") del += op.text;
    else ins += op.text;
  }
  flush();
  return trimPairs(out);
}

/**
 * У пары «было → стало» общий пробел по краям — не правка: «проверке » →
 * «процессам разработки » показываем как «проверке» → «процессам разработки».
 */
function trimPairs(ops: Op[]): Op[] {
  for (let i = 0; i + 1 < ops.length; i++) {
    const d = ops[i];
    const n = ops[i + 1];
    if (d.kind !== "del" || n.kind !== "ins") continue;
    let tail = 0;
    while (
      tail < d.text.length - 1 &&
      tail < n.text.length - 1 &&
      /\s/.test(d.text[d.text.length - 1 - tail]) &&
      d.text[d.text.length - 1 - tail] === n.text[n.text.length - 1 - tail]
    ) tail++;
    if (tail) {
      const moved = d.text.slice(d.text.length - tail);
      d.text = d.text.slice(0, -tail);
      n.text = n.text.slice(0, -tail);
      ops.splice(i + 2, 0, { kind: "eq", text: moved });
    }
    let head = 0;
    while (head < d.text.length - 1 && head < n.text.length - 1 && /\s/.test(d.text[head]) && d.text[head] === n.text[head]) head++;
    if (head) {
      const moved = d.text.slice(0, head);
      d.text = d.text.slice(head);
      n.text = n.text.slice(head);
      ops.splice(i, 0, { kind: "eq", text: moved });
      i++;
    }
  }
  const out: Op[] = [];
  for (const op of ops) push(out, op.kind, op.text);
  return out;
}

export function diffWords(a: string, b: string): Op[] {
  if (a === b) return a ? [{ kind: "eq", text: a }] : [];
  if (!a) return [{ kind: "ins", text: b }];
  if (!b) return [{ kind: "del", text: a }];
  const ops: Op[] = [];
  for (const part of diffArrays(tokenize(a), tokenize(b))) {
    push(ops, part.added ? "ins" : part.removed ? "del" : "eq", part.value.join(""));
  }
  return cleanup(ops);
}

interface Part {
  value: string[];
  added?: boolean;
  removed?: boolean;
}

/** Наибольшая возрастающая подпоследовательность по второй координате. */
function increasing(pairs: [number, number][]): [number, number][] {
  const tails: number[] = [];
  const prev: number[] = new Array(pairs.length).fill(-1);
  for (let i = 0; i < pairs.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < pairs[i][1]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out: [number, number][] = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.unshift(pairs[i]);
  return out;
}

/**
 * Построчное сравнение с опорой на строки, которые встречаются в обеих
 * версиях ровно по разу (идея patience diff). Пустых строк между абзацами
 * много, и голый Myers охотно выравнивает по ним: тогда неизменный абзац
 * «Конец.» выглядит удалённым и вставленным заново.
 */
function lineParts(la: string[], lb: string[]): Part[] {
  const count = (lines: string[]) => {
    const seen = new Map<string, { n: number; at: number }>();
    lines.forEach((line, at) => {
      const s = seen.get(line);
      if (s) s.n++;
      else seen.set(line, { n: 1, at });
    });
    return seen;
  };
  const ca = count(la);
  const cb = count(lb);
  const pairs: [number, number][] = [];
  for (const [line, s] of ca) {
    const t = cb.get(line);
    if (s.n === 1 && t?.n === 1 && /\S/.test(line)) pairs.push([s.at, t.at]);
  }
  pairs.sort((x, y) => x[0] - y[0]);
  const anchors = increasing(pairs);

  const parts: Part[] = [];
  let ai = 0;
  let bi = 0;
  for (const [an, bn] of [...anchors, [la.length, lb.length] as [number, number]]) {
    if (an > ai || bn > bi) parts.push(...(diffArrays(la.slice(ai, an), lb.slice(bi, bn)) as Part[]));
    if (an < la.length) parts.push({ value: [la[an]] });
    ai = an + 1;
    bi = bn + 1;
  }
  return parts;
}

export function diffText(a: string, b: string): Op[] {
  if (a === b) return a ? [{ kind: "eq", text: a }] : [];
  const parts = lineParts(splitLines(a), splitLines(b));
  const ops: Op[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i].added && !parts[i].removed) {
      push(ops, "eq", parts[i].value.join(""));
      continue;
    }
    let removed = "";
    let added = "";
    while (i < parts.length && (parts[i].added || parts[i].removed)) {
      if (parts[i].removed) removed += parts[i].value.join("");
      else added += parts[i].value.join("");
      i++;
    }
    i--;
    for (const op of diffWords(removed, added)) push(ops, op.kind, op.text);
  }
  return ops;
}

/** Сколько слов в тексте — для подписи «Удалён абзац · 18 слов». */
export function wordCount(text: string): number {
  return (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
}
