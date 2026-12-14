// Строки интерфейса на двух языках. Язык — как у Obsidian (или из настроек
// плагина). Глаголы без рода («правки от …», «удалён абзац»): по имени
// автора коммита род не угадать.

import type { ChangeKind } from "./core/track";

export type Lang = "en" | "ru";
export type LangPref = "auto" | Lang;

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const en1 = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function sameDay(a: Date, b: Date) {
  return a.toDateString() === b.toDateString();
}

const RU_MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const ru = {
  pluginName: "Правки соавтора",
  viewTitle: "Правки соавторов",
  unseen: "Не просмотрено",
  seen: "Просмотрено",
  empty: "Чужих правок нет. Когда соавтор что-нибудь пришлёт, оно появится здесь.",
  markAllSeen: "Отметить всё просмотренным",
  markSeen: "Просмотрено",
  showAgain: "Показать снова",
  prev: "Предыдущая правка",
  next: "Следующая правка",
  openSummary: "Открыть сводкой",
  seenBanner: "Правки соавтора просмотрены. Новые появятся здесь после следующей синхронизации.",
  newTag: "новая",
  deletedTag: "удалена",
  renamedTag: "имя",
  open: "открыта",
  localDiffers: "Здесь есть и твои правки, ещё не отправленные в git: подсветка может немного съехать — после синхронизации встанет на место.",
  summaryTitle: "Правки сводкой",
  summaryWas: "Было",
  summaryNow: "Стало",
  collapse: "свернуть",
  expand: "показать",
  deletedParagraph: "Удалён абзац",
  deletedText: "Удалено",
  noteChanged: "заметка изменена",
  gitMissing: "Правки соавтора: не нашёл git на этом компьютере. Укажи путь к нему в настройках плагина.",
  openFeed: "Открыть ленту",
  vault: "Хранилище",
  coauthors: "Соавторы",
  explorerNew: "новая заметка соавтора",
  explorerDot: "есть непросмотренные правки",
  rootRepo: "Корень хранилища",
  rootFolder: "корень",
  and: " и ",
  cmdOpenView: "Открыть ленту правок",
  cmdNext: "Следующая правка соавтора",
  cmdPrev: "Предыдущая правка соавтора",
  cmdMarkSeen: "Отметить заметку просмотренной",
  cmdMarkAll: "Отметить все правки просмотренными",
  cmdRefresh: "Проверить правки сейчас",
  kind: {
    insert: "вставка",
    delete: "удаление",
    replace: "замена",
    "paragraph-insert": "новый абзац",
    "item-insert": "новый пункт",
    "paragraph-delete": "удалён абзац",
  } as Record<ChangeKind, string>,
  changes: (n: number) => `${n} ${plural(n, "правка", "правки", "правок")}`,
  notes: (n: number) => `${n} ${plural(n, "заметка", "заметки", "заметок")}`,
  words: (n: number) => `${n} ${plural(n, "слово", "слова", "слов")}`,
  /** «сегодня, 18:25», «вчера, 22:10», «13 дек, 18:25». */
  when(seconds: number, now = Date.now()): string {
    const d = new Date(seconds * 1000);
    const n = new Date(now);
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const y = new Date(now);
    y.setDate(n.getDate() - 1);
    if (sameDay(d, n)) return `сегодня, ${hm}`;
    if (sameDay(d, y)) return `вчера, ${hm}`;
    return `${d.getDate()} ${RU_MONTHS[d.getMonth()]}, ${hm}`;
  },
  day: (s: number) => `${new Date(s * 1000).getDate()} ${RU_MONTHS[new Date(s * 1000).getMonth()]}`,
  /** «5 правок в 2 коммитах с твоего прошлого просмотра (12 дек)». */
  banner(n: number, k: number, since: string | null): string {
    const tail = since ? ` с твоего прошлого просмотра (${since})` : "";
    return `${this.changes(n)} в ${k} ${plural(k, "коммите", "коммитах", "коммитах")}${tail}`;
  },
  newNote: (when: string) => `новая заметка · ${when}`,
  meta: (i: number, n: number, kind: string, subject: string, when: string) => `Правка ${i} из ${n} · ${kind} · коммит «${subject}» · ${when}`,
  was: (text: string) => `было: «${text}»`,
  renamed: (from: string, to: string, who: string) => `Переименована: «${from}» → «${to}» (${who})`,
  propsChanged: (keys: string) => `Изменены свойства: ${keys}`,
  notifyTitle: (who: string) => `↓ ${who}: новые правки`,
  notifyMeta: (repo: string, n: number) => `${repo} · ${n} ${plural(n, "коммит", "коммита", "коммитов")}`,
  notifyMore: (n: number) => `и ещё ${n} ${plural(n, "заметка", "заметки", "заметок")}`,
  repoCoauthors: (list: string) => `соавторы: ${list}`,
  repoSilent: "чужих коммитов нет — плагин здесь молчит",
  repoUnseen: (n: number) => `${n} ${plural(n, "заметка", "заметки", "заметок")} не просмотрено`,
  groupEdited: (n: number) => `${n} с правками`,
  groupNew: (n: number) => `${n} ${plural(n, "новая", "новых", "новых")}`,
  groupDeleted: (n: number) => `${n} ${plural(n, "удалена", "удалены", "удалено")}`,
  groupSeen: (folder: string) => `Отметить просмотренной всю папку «${folder}»`,
  seenAt: (when: string) => `просмотрено ${when}`,
  set: {
    who: "Кто я",
    whoDesc: (ids: string) => `Свои коммиты не подсвечиваются. Имя и адрес берутся из git на этом компьютере: ${ids}.`,
    notRead: "пока не прочитаны",
    aliases: "Это тоже я",
    aliasesDesc: "Если коммитишь с другого компьютера под другим именем или адресом — по одному в строке.",
    where: "Где смотреть",
    noRepos: "Папок с git в хранилище не нашлось.",
    show: "Как показывать",
    deleted: "Удалённый текст",
    deletedDesc: "Удалённые абзацы можно свернуть в плашку, показывать зачёркнутыми или скрыть совсем.",
    deletedOpts: { collapse: "Свернуть плашкой", strike: "Зачёркнутым", hide: "Скрыть" },
    summary: "Сводка вместо подсветки",
    summaryDesc: "Если правок в заметке больше этого числа, плашка предложит таблицу «было / стало».",
    notify: "Уведомление о новых правках",
    notifyDesc: "Всплывает, когда в git пришли чужие коммиты.",
    language: "Язык",
    languageDesc: "Как у Obsidian или вручную. Названия команд сменятся после перезапуска.",
    languageOpts: { auto: "Как у Obsidian", en: "English", ru: "Русский" },
    gitPath: "Путь к git",
    gitPathDesc: "Пусто — найти самим. Нужен, только если git стоит в необычном месте.",
  },
};

type Pack = typeof ru;

const en: Pack = {
  pluginName: "Coauthor Changes",
  viewTitle: "Coauthor changes",
  unseen: "Not seen yet",
  seen: "Seen",
  empty: "No changes from others. When a co-author sends something, it will show up here.",
  markAllSeen: "Mark all as seen",
  markSeen: "Seen",
  showAgain: "Show again",
  prev: "Previous change",
  next: "Next change",
  openSummary: "Open as a table",
  seenBanner: "Co-author changes marked as seen. New ones will show up here after the next sync.",
  newTag: "new",
  deletedTag: "deleted",
  renamedTag: "renamed",
  open: "open",
  localDiffers: "You have your own changes here that are not in git yet, so highlights may shift a little. They will settle after you sync.",
  summaryTitle: "Changes as a table",
  summaryWas: "Before",
  summaryNow: "After",
  collapse: "hide",
  expand: "show",
  deletedParagraph: "Deleted paragraph",
  deletedText: "Deleted",
  noteChanged: "note changed",
  gitMissing: "Coauthor Changes: git was not found on this computer. Set its path in the plugin settings.",
  openFeed: "Open the list",
  vault: "Vault",
  coauthors: "Co-authors",
  explorerNew: "new note from a co-author",
  explorerDot: "has changes you have not seen",
  rootRepo: "Vault root",
  rootFolder: "root",
  and: " and ",
  cmdOpenView: "Open the list of changes",
  cmdNext: "Next co-author change",
  cmdPrev: "Previous co-author change",
  cmdMarkSeen: "Mark this note as seen",
  cmdMarkAll: "Mark all changes as seen",
  cmdRefresh: "Check for changes now",
  kind: {
    insert: "insertion",
    delete: "deletion",
    replace: "replacement",
    "paragraph-insert": "new paragraph",
    "item-insert": "new list item",
    "paragraph-delete": "deleted paragraph",
  },
  changes: (n) => en1(n, "change", "changes"),
  notes: (n) => en1(n, "note", "notes"),
  words: (n) => en1(n, "word", "words"),
  /** “today, 18:25”, “yesterday, 22:10”, “Dec 13, 18:25”. */
  when(seconds, now = Date.now()) {
    const d = new Date(seconds * 1000);
    const n = new Date(now);
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const y = new Date(now);
    y.setDate(n.getDate() - 1);
    if (sameDay(d, n)) return `today, ${hm}`;
    if (sameDay(d, y)) return `yesterday, ${hm}`;
    return `${EN_MONTHS[d.getMonth()]} ${d.getDate()}, ${hm}`;
  },
  day: (s) => `${EN_MONTHS[new Date(s * 1000).getMonth()]} ${new Date(s * 1000).getDate()}`,
  banner(n, k, since) {
    const tail = since ? ` since you last looked (${since})` : "";
    return `${this.changes(n)} in ${en1(k, "commit", "commits")}${tail}`;
  },
  newNote: (when) => `new note · ${when}`,
  meta: (i, n, kind, subject, when) => `Change ${i} of ${n} · ${kind} · commit “${subject}” · ${when}`,
  was: (text) => `was: “${text}”`,
  renamed: (from, to, who) => `Renamed: “${from}” → “${to}” (${who})`,
  propsChanged: (keys) => `Properties changed: ${keys}`,
  notifyTitle: (who) => `↓ ${who}: new changes`,
  notifyMeta: (repo, n) => `${repo} · ${en1(n, "commit", "commits")}`,
  notifyMore: (n) => `and ${en1(n, "more note", "more notes")}`,
  repoCoauthors: (list) => `co-authors: ${list}`,
  repoSilent: "no commits from others — the plugin stays quiet here",
  repoUnseen: (n) => `${en1(n, "note", "notes")} not seen yet`,
  groupEdited: (n) => `${n} changed`,
  groupNew: (n) => `${n} new`,
  groupDeleted: (n) => `${n} deleted`,
  groupSeen: (folder) => `Mark the whole folder “${folder}” as seen`,
  seenAt: (when) => `seen ${when}`,
  set: {
    who: "Who I am",
    whoDesc: (ids) => `Your own commits are never highlighted. Name and email come from git on this computer: ${ids}.`,
    notRead: "not read yet",
    aliases: "Also me",
    aliasesDesc: "If you commit from another computer under a different name or email, add them here, one per line.",
    where: "Where to look",
    noRepos: "No git folders found in this vault.",
    show: "Display",
    deleted: "Deleted text",
    deletedDesc: "Deleted paragraphs can be collapsed into a chip, shown struck through, or hidden.",
    deletedOpts: { collapse: "Collapse into a chip", strike: "Struck through", hide: "Hide" },
    summary: "Table instead of highlights",
    summaryDesc: "If a note has more changes than this, the banner offers a before / after table.",
    notify: "Notify about new changes",
    notifyDesc: "Pops up when commits from others arrive in git.",
    language: "Language",
    languageDesc: "Follow Obsidian or pick one. Command names change after a restart.",
    languageOpts: { auto: "Same as Obsidian", en: "English", ru: "Русский" },
    gitPath: "Path to git",
    gitPathDesc: "Leave empty to find it automatically. Only needed if git lives somewhere unusual.",
  },
};

const PACKS: Record<Lang, Pack> = { en, ru };

/** Язык Obsidian: он хранит его в localStorage, без записи — английский. */
export function obsidianLang(): Lang {
  try {
    const lang = (typeof window !== "undefined" && window.localStorage.getItem("language")) || "en";
    return lang.toLowerCase().startsWith("ru") ? "ru" : "en";
  } catch {
    return "en";
  }
}

export let S: Pack = PACKS[obsidianLang()];

export function setLanguage(pref: LangPref): void {
  S = PACKS[pref === "auto" ? obsidianLang() : pref];
}

// Короткие обёртки — чтобы не писать S. в каждой строке.
export const changes = (n: number) => S.changes(n);
export const notes = (n: number) => S.notes(n);
export const words = (n: number) => S.words(n);
export const when = (seconds: number, now = Date.now()) => S.when(seconds, now);
export const day = (seconds: number) => S.day(seconds);
export const bannerText = (n: number, k: number, since: number | null) => S.banner(n, k, since ? S.day(since) : null);
