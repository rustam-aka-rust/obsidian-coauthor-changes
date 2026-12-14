// ---------------------------------------------------------------------------
// Ядро без Obsidian и без git: пословное сравнение и прокрутка коммитов.
// ---------------------------------------------------------------------------

import { diffText, diffWords, tokenize, wordCount } from "../src/core/diff";
import { apply, CommitInfo, groups, initial, Tracked } from "../src/core/track";
import { eq, ok, test } from "./harness";

const co = (n: number, subject = "немного дописал"): CommitInfo => ({
  hash: `m${n}`,
  author: "Соавтор",
  email: "coauthor@example.com",
  time: 1_000 + n,
  subject,
  foreign: true,
});
const me = (n: number): CommitInfo => ({
  hash: `r${n}`,
  author: "Автор",
  email: "author@example.com",
  time: 1_000 + n,
  subject: "моё",
  foreign: false,
});

const shown = (t: Tracked) => ({
  ins: t.inserts.map((r) => t.text.slice(r.from, r.to)),
  del: t.deletions.map((d) => d.text),
});

test("токены: слова, пробелы, знаки, кириллица", () => {
  eq(tokenize("Чем тяжелее, тем строже."), ["Чем", " ", "тяжелее", ",", " ", "тем", " ", "строже", "."]);
});

test("замена слова внутри абзаца — одно «было → стало», остальное совпадает", () => {
  const ops = diffWords("Чем тяжелее стоимость отказа, тем строже", "Чем тяжелее последствия отказа, тем строже");
  eq(ops, [
    { kind: "eq", text: "Чем тяжелее " },
    { kind: "del", text: "стоимость" },
    { kind: "ins", text: "последствия" },
    { kind: "eq", text: " отказа, тем строже" },
  ]);
});

test("две соседние заменённые фразы не дробятся на пробеле", () => {
  const ops = diffWords("к проверке системы", "к процессам разработки системы");
  eq(ops, [
    { kind: "eq", text: "к " },
    { kind: "del", text: "проверке" },
    { kind: "ins", text: "процессам разработки" },
    { kind: "eq", text: " системы" },
  ]);
});

test("короткое общее слово не режет замену: once a day → a few times a week", () => {
  const ops = diffWords("through git once a day. Each", "through git a few times a week. Each");
  eq(ops, [
    { kind: "eq", text: "through git " },
    { kind: "del", text: "once a day" },
    { kind: "ins", text: "a few times a week" },
    { kind: "eq", text: ". Each" },
  ]);
});

test("diffText: правка в одном абзаце не трогает соседние, склейка даёт оба текста", () => {
  const a = "# Заголовок\n\nПервый абзац текста.\n\nВторой абзац.\n";
  const b = "# Заголовок\n\nПервый абзац этого текста.\n\nВторой абзац.\n";
  const ops = diffText(a, b);
  eq(ops.filter((o) => o.kind !== "eq"), [{ kind: "ins", text: "этого " }]);
  eq(ops.filter((o) => o.kind !== "ins").map((o) => o.text).join(""), a);
  eq(ops.filter((o) => o.kind !== "del").map((o) => o.text).join(""), b);
});

test("diffText: новый абзац и удалённый абзац", () => {
  const a = "Один.\n\nДва.\n\nТри.\n";
  const b = "Один.\n\nДва.\n\nПолтора.\n";
  const ops = diffText(a, b);
  eq(ops.filter((o) => o.kind !== "eq"), [
    { kind: "del", text: "Три" },
    { kind: "ins", text: "Полтора" },
  ]);
  eq(wordCount("Можно было бы договориться писать каждое предложение"), 7);
});

test("прокрутка: чужая вставка подсвечена, своя — нет", () => {
  let t = initial("Мы пишем текст вдвоём.\n");
  t = apply(t, "Мы пишем текст вдвоём через git.\n", co(1));
  t = apply(t, "Мы спокойно пишем текст вдвоём через git.\n", me(2));
  eq(shown(t), { ins: [" через git"], del: [] });
  eq(t.text.slice(t.inserts[0].from, t.inserts[0].to), " через git", "диапазон сдвинулся за моей вставкой");
});

test("прокрутка: замена слова соавтором — удаление стоит прямо перед вставкой", () => {
  let t = initial("непонятно, где поменял соавтор\n");
  t = apply(t, "непонятно, что именно поменял соавтор\n", co(1));
  eq(shown(t), { ins: ["что именно"], del: ["где"] });
  eq(t.deletions[0].at, t.inserts[0].from);
  const g = groups(t);
  eq(g.map((x) => [x.kind, x.deleted, x.inserted]), [["replace", "где", "что именно"]]);
});

test("прокрутка: соавтор вставил и сам же убрал — правки нет", () => {
  let t = initial("Текст.\n");
  t = apply(t, "Текст с лишним.\n", co(1));
  t = apply(t, "Текст.\n", co(2));
  eq(shown(t), { ins: [], del: [] });
});

test("прокрутка: я удалил часть его вставки — остаток подсвечен", () => {
  let t = initial("Начало. Конец.\n");
  t = apply(t, "Начало. Вставка из трёх слов. Конец.\n", co(1));
  t = apply(t, "Начало. Вставка слов. Конец.\n", me(2));
  // Куски сомкнулись после моего удаления — это один диапазон.
  eq(shown(t).ins, ["Вставка слов. "]);
});

test("прокрутка: соавтор удалил мой свежий текст — это его удаление", () => {
  let t = initial("А.\n");
  t = apply(t, "А. Моё дополнение.\n", me(1));
  t = apply(t, "А.\n", co(2));
  eq(shown(t), { ins: [], del: [" Моё дополнение."] });
});

test("рабочая копия: мои неотправленные правки сдвигают подсветку", () => {
  let t = initial("Первый абзац.\n\nВторой абзац.\n");
  t = apply(t, "Первый абзац.\n\nВторой важный абзац.\n", co(1));
  const local = apply(t, "Новая строка сверху.\n\nПервый абзац.\n\nВторой важный абзац.\n", null);
  eq(local.text.slice(local.inserts[0].from, local.inserts[0].to), "важный ");
});

test("виды правок: новый пункт, новый абзац, удалён абзац", () => {
  let t = initial("Что нужно:\n- видеть;\n\nСередина.\n\nСтарый абзац про строки.\n\nКонец.\n");
  t = apply(t, "Что нужно:\n- видеть;\n- отмечать.\n\nСередина.\n\nКонец.\n\nНовый абзац.\n", co(1));
  const kinds = groups(t).map((g) => g.kind);
  ok(kinds.includes("item-insert"), `нет пункта: ${kinds}`);
  ok(kinds.includes("paragraph-delete"), `нет удалённого абзаца: ${kinds}`);
  ok(kinds.includes("paragraph-insert"), `нет нового абзаца: ${kinds}`);
});

test("группа берёт последний коммит, тронувший место", () => {
  let t = initial("Один два три.\n");
  t = apply(t, "Один два с половиной три.\n", co(1, "первый"));
  t = apply(t, "Один два с половиной и ещё три.\n", co(2, "второй"));
  const g = groups(t);
  eq(g.length, 1);
  eq(g[0].commit.subject, "второй");
});
