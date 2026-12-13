// Строки интерфейса. Глаголы — без рода («правки от …», «удалён абзац»):
// по имени автора коммита род не угадать.

import type { ChangeKind } from "./core/track";

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export const changes = (n: number) => `${n} ${plural(n, "правка", "правки", "правок")}`;
export const commits = (n: number) => `${n} ${plural(n, "коммите", "коммитах", "коммитах")}`;
export const notes = (n: number) => `${n} ${plural(n, "заметка", "заметки", "заметок")}`;
export const words = (n: number) => `${n} ${plural(n, "слово", "слова", "слов")}`;

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** «сегодня, 18:25», «вчера, 22:10», «13 дек, 18:25». */
export function when(seconds: number, now = Date.now()): string {
  const d = new Date(seconds * 1000);
  const n = new Date(now);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return `сегодня, ${hm}`;
  const y = new Date(now);
  y.setDate(n.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `вчера, ${hm}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${hm}`;
}

/** «12 дек» — для «с твоего прошлого просмотра». */
export function day(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export const KIND: Record<ChangeKind, string> = {
  insert: "вставка",
  delete: "удаление",
  replace: "замена",
  "paragraph-insert": "новый абзац",
  "item-insert": "новый пункт",
  "paragraph-delete": "удалён абзац",
};

export const S = {
  pluginName: "Правки соавтора",
  viewTitle: "Правки соавторов",
  ribbon: "Правки соавторов",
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
  open: "открыта",
  localDiffers: "Здесь есть и твои правки, ещё не отправленные в git: подсветка может немного съехать — после синхронизации встанет на место.",
  summaryTitle: "Правки сводкой",
  summaryWas: "Было",
  summaryNow: "Стало",
  collapse: "свернуть",
  expand: "показать",
  gitMissing: "Правки соавтора: не нашёл git на этом компьютере. Укажи путь к нему в настройках плагина.",
  cmdOpenView: "Открыть ленту правок",
  cmdNext: "Следующая правка соавтора",
  cmdPrev: "Предыдущая правка соавтора",
  cmdMarkSeen: "Отметить заметку просмотренной",
  cmdMarkAll: "Отметить все правки просмотренными",
  cmdRefresh: "Проверить правки сейчас",
};

/** «5 правок в 2 коммитах с твоего прошлого просмотра (12 дек)». */
export function bannerText(n: number, k: number, since: number | null): string {
  const tail = since ? ` с твоего прошлого просмотра (${day(since)})` : "";
  return `${changes(n)} в ${commits(k)}${tail}`;
}
