// ---------------------------------------------------------------------------
// Что показать по заметке и по репозиторию: чужие правки с последнего
// просмотра. Без Obsidian — только GitDeps, поэтому гоняется в тестах на
// настоящем git.
//
// Закладки: у репозитория есть «базовая линия» (с чего начинаем смотреть), у
// заметки — коммит, на котором её отметили просмотренной. Закладка заметки
// ищется и по её прежним именам: соавтор мог переименовать её после просмотра.
// ---------------------------------------------------------------------------

import { apply, ChangeGroup, CommitInfo, groups, initial, Tracked } from "./core/track";
import { commitTime, GitDeps, Identity, log, LogEntry, show, sideCommits } from "./git";

export interface Me {
  names: Set<string>;
  emails: Set<string>;
}

/** «Я» = имя и адрес из git плюс дополнительные из настроек («это тоже я»). */
export function makeMe(ids: Identity[], aliases: string[]): Me {
  const me: Me = { names: new Set(), emails: new Set() };
  const add = (value: string) => {
    const v = value.trim().toLowerCase();
    if (!v) return;
    if (v.includes("@")) me.emails.add(v);
    else me.names.add(v);
  };
  for (const id of ids) {
    add(id.name);
    add(id.email);
  }
  aliases.forEach(add);
  return me;
}

export function isMine(me: Me, who: { author: string; email: string }): boolean {
  return me.emails.has(who.email.trim().toLowerCase()) || me.names.has(who.author.trim().toLowerCase());
}

export function isNote(path: string): boolean {
  return path.toLowerCase().endsWith(".md");
}

export interface Bookmarks {
  /** Коммит, с которого смотрим, если у заметки своей закладки нет. */
  baseline: string;
  baselineTime: number | null;
  /** Путь заметки в репозитории → коммит, на котором её отметили. */
  files: Record<string, string>;
}

export interface FileReport {
  path: string;
  head: string;
  /** Закладка, от которой считали. */
  bookmark: string;
  bookmarkTime: number | null;
  /** Текст на HEAD с чужими вставками и удалениями. */
  tracked: Tracked;
  changes: ChangeGroup[];
  /** Чужие коммиты, тронувшие заметку после закладки, от старых к новым. */
  foreign: CommitInfo[];
  created: CommitInfo | null;
  renamedFrom: { path: string; commit: CommitInfo } | null;
  deleted: CommitInfo | null;
}

interface Touch {
  index: number;
  entry: LogEntry;
  before: string | null;
  after: string | null;
  status: string;
}

/** Коммиты, тронувшие файл, и все его имена — от нынешнего назад. */
function history(entries: LogEntry[], path: string): { touches: Touch[]; aliases: string[] } {
  const touches: Touch[] = [];
  const aliases = [path];
  let p = path;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    const fc = entry.files.find((f) => f.path === p && f.status !== "C");
    if (!fc) continue;
    if (fc.status === "R" && fc.oldPath) {
      touches.unshift({ index: i, entry, before: fc.oldPath, after: p, status: "R" });
      p = fc.oldPath;
      aliases.push(p);
    } else if (fc.status === "A") {
      touches.unshift({ index: i, entry, before: null, after: p, status: "A" });
      break;
    } else if (fc.status === "D") {
      touches.unshift({ index: i, entry, before: p, after: null, status: "D" });
    } else {
      touches.unshift({ index: i, entry, before: p, after: p, status: fc.status });
    }
  }
  return { touches, aliases };
}

function info(entry: { hash: string; author: string; email: string; time: number; subject: string }, me: Me): CommitInfo {
  return {
    hash: entry.hash,
    author: entry.author,
    email: entry.email,
    time: entry.time,
    subject: entry.subject,
    foreign: !isMine(me, entry),
  };
}

/** Логи диапазонов, прочитанные один раз за проход. */
export class LogCache {
  private logs = new Map<string, Promise<LogEntry[]>>();
  private times = new Map<string, Promise<number | null>>();
  constructor(
    private deps: GitDeps,
    private cwd: string,
  ) {}
  get(range: string): Promise<LogEntry[]> {
    if (!this.logs.has(range)) this.logs.set(range, log(this.deps, this.cwd, range));
    return this.logs.get(range)!;
  }
  time(rev: string): Promise<number | null> {
    if (!this.times.has(rev)) this.times.set(rev, commitTime(this.deps, this.cwd, rev));
    return this.times.get(rev)!;
  }
}

/**
 * Чей шаг. Обычный коммит — его автора. Слияние приносит правки влитой ветки:
 * если её коммиты, тронувшие файл, все мои — шаг мой (соавтор влил мои правки
 * к себе), если есть чужие — чужой, с подписью последнего чужого коммита.
 */
async function attribution(deps: GitDeps, cwd: string, t: Touch, me: Me): Promise<CommitInfo> {
  const e = t.entry;
  if (e.parents.length < 2) return info(e, me);
  const paths = [...new Set([t.before, t.after].filter((p): p is string => !!p))];
  const side = (await Promise.all(e.parents.slice(1).map((p) => sideCommits(deps, cwd, e.parents[0], p, paths)))).flat();
  if (!side.length) return info(e, me);
  const foreign = side.filter((c) => !isMine(me, c)).sort((a, b) => b.time - a.time);
  if (!foreign.length) return { ...info(e, me), foreign: false };
  return { ...info(foreign[0], me), foreign: true };
}

/**
 * Отчёт по одной заметке. Закладка — самая свежая из закладок заметки под
 * всеми её именами, иначе базовая линия. Смотрим коммиты, недостижимые из
 * закладки: так закладка работает, даже если после неё соавтор влил её к себе
 * слиянием и она ушла с линии первых родителей.
 */
export async function fileReport(
  deps: GitDeps,
  cwd: string,
  logs: LogCache,
  head: string,
  marks: Bookmarks,
  me: Me,
  path: string,
): Promise<FileReport> {
  const { aliases } = history(await logs.get(`${marks.baseline}..${head}`), path);
  let bookmark = marks.baseline;
  let bookmarkTime = marks.baselineTime;
  for (const alias of aliases) {
    const mark = marks.files[alias];
    if (!mark || mark === bookmark) continue;
    const time = await logs.time(mark);
    if (time !== null && (bookmarkTime === null || time >= bookmarkTime)) {
      bookmark = mark;
      bookmarkTime = time;
    }
  }

  const report: FileReport = {
    path,
    head,
    bookmark,
    bookmarkTime,
    tracked: initial(""),
    changes: [],
    foreign: [],
    created: null,
    renamedFrom: null,
    deleted: null,
  };

  const { touches } = history(await logs.get(`${bookmark}..${head}`), path);
  if (!touches.length) return report;
  const steps = await Promise.all(touches.map(async (t) => ({ t, commit: await attribution(deps, cwd, t, me) })));
  if (!steps.some((s) => s.commit.foreign)) return report;
  report.foreign = steps
    .filter((s) => s.commit.foreign)
    .map((s) => s.commit)
    .filter((c, i, all) => all.findIndex((x) => x.hash === c.hash) === i);

  const first = touches[0];
  let state = initial(first.before ? ((await show(deps, cwd, `${first.entry.hash}^1`, first.before)) ?? "") : "");
  for (const { t, commit } of steps) {
    if (t.status === "A" && commit.foreign) report.created = commit;
    if (t.status === "R" && commit.foreign && !report.renamedFrom && t.before) report.renamedFrom = { path: t.before, commit };
    if (t.after === null) {
      report.deleted = commit.foreign ? commit : null;
      state = initial("");
      continue;
    }
    state = apply(state, (await show(deps, cwd, t.entry.hash, t.after)) ?? "", commit);
  }
  // Новая заметка целиком — подсвечивать всё бессмысленно, хватит плашки.
  if (report.created) state = initial(state.text);
  report.tracked = state;
  report.changes = groups(state);
  return report;
}

/** Есть ли что показывать человеку. */
export function hasNews(r: FileReport): boolean {
  return r.changes.length > 0 || !!r.created || !!r.renamedFrom || !!r.deleted;
}

/** Нынешнее имя файла, который коммит `i` назвал `path`. */
function forward(entries: LogEntry[], i: number, path: string): string {
  let p = path;
  for (let j = i + 1; j < entries.length; j++) {
    const fc = entries[j].files.find((f) => f.status === "R" && f.oldPath === p);
    if (fc) p = fc.path;
  }
  return p;
}

/** Все заметки репозитория с непросмотренными чужими правками. */
export async function repoReports(
  deps: GitDeps,
  cwd: string,
  logs: LogCache,
  head: string,
  marks: Bookmarks,
  me: Me,
): Promise<FileReport[]> {
  const entries = await logs.get(`${marks.baseline}..${head}`);
  const paths = new Set<string>();
  entries.forEach((entry, i) => {
    // Слияние своего автора тоже смотрим: оно могло принести чужие правки.
    if (isMine(me, entry) && entry.parents.length < 2) return;
    for (const f of entry.files) if (isNote(f.path)) paths.add(forward(entries, i, f.path));
  });
  const out: FileReport[] = [];
  for (const path of paths) {
    const r = await fileReport(deps, cwd, logs, head, marks, me, path);
    if (hasNews(r)) out.push(r);
  }
  return out.sort((a, b) => latest(b) - latest(a));
}

export function latest(r: FileReport): number {
  return r.foreign.length ? r.foreign[r.foreign.length - 1].time : 0;
}

/** Разные авторы чужих коммитов, в порядке появления. */
export function authors(r: FileReport): string[] {
  return [...new Set(r.foreign.map((c) => c.author))];
}
