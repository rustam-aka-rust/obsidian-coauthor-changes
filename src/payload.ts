// ---------------------------------------------------------------------------
// Отчёт по заметке → то, что рисует редактор. Позиции считаются по тексту,
// который сейчас открыт в редакторе: мои неотправленные правки прокручиваются
// как ещё один свой шаг (apply с commit = null).
// ---------------------------------------------------------------------------

import { apply, ChangeGroup, ChangeKind, CommitInfo, groups, visibleDeletion } from "./core/track";
import { authors, FileReport } from "./model";
import { DeletedMode } from "./settings";
import { S, when } from "./strings";

export interface InsertItem {
  from: number;
  to: number;
  group: number;
  title: string;
}

export interface DeletionItem {
  at: number;
  text: string;
  /** Сразу за удалённым — вставка (замена): нужен зазор между «было» и «стало». */
  beforeInsert: boolean;
  group: number;
  title: string;
}

export interface GroupItem {
  from: number;
  to: number;
  kind: ChangeKind;
  deleted: string;
  inserted: string;
  commit: CommitInfo;
}

export interface Payload {
  /** Путь заметки в хранилище. */
  path: string;
  seen: boolean;
  who: string;
  commits: number;
  since: number | null;
  created: CommitInfo | null;
  inserts: InsertItem[];
  deletions: DeletionItem[];
  groups: GroupItem[];
  /** Строки под плашкой: переименование, свойства, мои неотправленные правки. */
  notes: string[];
  deletedMode: DeletedMode;
  summary: boolean;
}

function title(commit: CommitInfo, was?: string): string {
  const head = `${commit.author} · ${when(commit.time)} · «${commit.subject}»`;
  if (!was || !/\S/.test(was)) return head;
  const short = was.length > 120 ? `${was.slice(0, 117)}…` : was;
  return `${head}\n${S.was(short.replace(/\n+/g, " ").trim())}`;
}

function groupOf(list: ChangeGroup[], from: number, to: number): number {
  return list.findIndex((g) => g.from <= from && to <= g.to);
}

function baseName(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.md$/i, "");
}

/** Ключи свойств, чьи строки задеты правками во фронтматтере. */
export function touchedProperties(text: string, list: ChangeGroup[]): string[] {
  const m = /^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/.exec(text);
  if (!m) return [];
  const end = m[0].length;
  const keys = new Set<string>();
  for (const g of list) {
    if (g.from >= end) continue;
    const lineStart = text.lastIndexOf("\n", Math.max(0, g.from - 1)) + 1;
    // Ключ — ближайшая строка «ключ:» выше места правки (значение может быть списком).
    const before = text.slice(0, Math.max(lineStart, g.from) + 1).split("\n").reverse();
    for (const line of before) {
      const key = /^([A-Za-zА-Яа-яЁё0-9_][^:\n]*):/.exec(line);
      if (key) {
        keys.add(key[1].trim());
        break;
      }
    }
  }
  return [...keys];
}

export function buildPayload(
  vaultPath: string,
  report: FileReport,
  editorText: string,
  opts: { deletedMode: DeletedMode; summaryThreshold: number; seen: boolean },
): Payload {
  const local = apply(report.tracked, editorText, null);
  const list = groups(local);
  const notes: string[] = [];
  if (report.renamedFrom) {
    notes.push(S.renamed(baseName(report.renamedFrom.path), baseName(report.path), report.renamedFrom.commit.author));
  }
  const props = touchedProperties(local.text, list);
  if (props.length) notes.push(S.propsChanged(props.join(", ")));
  if (editorText !== report.tracked.text) notes.push(S.localDiffers);

  return {
    path: vaultPath,
    seen: opts.seen,
    who: authors(report).join(", "),
    commits: report.foreign.length,
    since: report.bookmarkTime,
    created: report.created,
    inserts: local.inserts.map((r) => ({
      from: r.from,
      to: r.to,
      group: groupOf(list, r.from, r.to),
      title: title(r.commit, list[groupOf(list, r.from, r.to)]?.deleted),
    })),
    deletions: local.deletions.filter(visibleDeletion).map((d) => ({
      at: d.at,
      text: d.text,
      beforeInsert: local.inserts.some((r) => r.from === d.at),
      group: groupOf(list, d.at, d.at),
      title: title(d.commit),
    })),
    groups: list.map((g) => ({ from: g.from, to: g.to, kind: g.kind, deleted: g.deleted, inserted: g.inserted, commit: g.commit })),
    notes,
    deletedMode: opts.deletedMode,
    summary: list.length > opts.summaryThreshold,
  };
}
