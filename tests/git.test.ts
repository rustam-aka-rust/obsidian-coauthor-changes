// ---------------------------------------------------------------------------
// Отчёты на настоящем git: временный «сервер» (bare-репозиторий) и два клона —
// автор и соавтор. Глобальный конфиг git отключён, чтобы тест не зависел от
// машины.
// ---------------------------------------------------------------------------

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { GitDeps, head, identity, lastCommitBy } from "../src/git";
import { Bookmarks, fileReport, isMine, LogCache, makeMe, repoReports } from "../src/model";
import { eq, ok, test } from "./harness";

const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };

const deps: GitDeps = {
  run: (args, cwd) =>
    new Promise((resolve) =>
      execFile("git", args, { cwd, env }, (error, stdout, stderr) =>
        resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }),
      ),
    ),
};

async function sh(cwd: string, ...args: string[]) {
  const result = await deps.run(args, cwd);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

const NOTE = "InProgress/Статья/Обсуждение.md";
const TEXT = "# Обсуждение\n\nЧем тяжелее стоимость отказа, тем строже требования.\n\nВторой абзац.\n";

interface Bench {
  root: string;
  author: string;
  coauthor: string;
}

async function bench(): Promise<Bench> {
  const root = mkdtempSync(path.join(tmpdir(), "coauthor-git-"));
  const remote = path.join(root, "server.git");
  await sh(root, "init", "-q", "--bare", "-b", "master", remote);
  const clone = async (name: string, who: string) => {
    const dir = path.join(root, name);
    await sh(root, "clone", "-q", remote, dir);
    await sh(dir, "config", "user.name", who);
    await sh(dir, "config", "user.email", `${name}@example.com`);
    return dir;
  };
  const author = await clone("author", "Автор");
  write(author, NOTE, TEXT);
  await commit(author, "Первая версия");
  await sh(author, "push", "-q", "-u", "origin", "master");
  const coauthor = await clone("coauthor", "Соавтор");
  return { root, author, coauthor };
}

function write(repo: string, file: string, text: string) {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
}

async function commit(repo: string, message: string) {
  await sh(repo, "add", "-A");
  await sh(repo, "commit", "-q", "-m", message);
}

async function sync(repo: string) {
  await sh(repo, "pull", "-q", "--rebase");
  await sh(repo, "push", "-q");
}

async function withBench(fn: (b: Bench) => Promise<void>) {
  const b = await bench();
  try {
    await fn(b);
  } finally {
    rmSync(b.root, { recursive: true, force: true });
  }
}

/** Закладки автора: базовая линия — его последний коммит, как при первом запуске. */
async function marksOf(repo: string, files: Record<string, string> = {}): Promise<Bookmarks> {
  const me = makeMe([await identity(deps, repo)], []);
  const baseline = (await lastCommitBy(deps, repo, (e) => isMine(me, e)))!;
  return { baseline, baselineTime: null, files };
}

async function reportFor(repo: string, marks: Bookmarks, file = NOTE) {
  const me = makeMe([await identity(deps, repo)], []);
  const h = (await head(deps, repo))!;
  return { report: await fileReport(deps, repo, new LogCache(deps, repo), h, marks, me, file), me, h };
}

test("git: правка соавтора после моего последнего коммита — замена слова", () =>
  withBench(async ({ author, coauthor }) => {
    const marks = await marksOf(author);
    write(coauthor, NOTE, TEXT.replace("стоимость", "последствия"));
    await commit(coauthor, "немного дописал");
    await sync(coauthor);
    await sh(author, "pull", "-q", "--rebase");

    const { report } = await reportFor(author, marks);
    eq(report.changes.map((c) => [c.kind, c.deleted, c.inserted, c.commit.subject]), [
      ["replace", "стоимость", "последствия", "немного дописал"],
    ]);
    eq(report.foreign.map((c) => c.author), ["Соавтор"]);
  }));

test("git: мой коммит между двумя его — мои правки не подсвечены", () =>
  withBench(async ({ author, coauthor }) => {
    const marks = await marksOf(author);
    let text = TEXT.replace("Второй абзац.", "Второй абзац, дописанный соавтором.");
    write(coauthor, NOTE, text);
    await commit(coauthor, "первый ход");
    await sync(coauthor);

    await sh(author, "pull", "-q", "--rebase");
    text = text.replace("# Обсуждение", "# Обсуждение результатов");
    write(author, NOTE, text);
    await commit(author, "мой заголовок");
    await sync(author);

    await sh(coauthor, "pull", "-q", "--rebase");
    write(coauthor, NOTE, text.replace("строже требования", "строже требования к системе"));
    await commit(coauthor, "второй ход");
    await sync(coauthor);
    await sh(author, "pull", "-q", "--rebase");

    const { report } = await reportFor(author, marks);
    const inserted = report.changes.map((c) => c.inserted);
    eq(inserted, [" к системе", ", дописанный соавтором"]);
  }));

test("git: «просмотрено» на коммите — старые правки уходят, новые видны", () =>
  withBench(async ({ author, coauthor }) => {
    const marks = await marksOf(author);
    write(coauthor, NOTE, TEXT.replace("Второй абзац.", "Второй абзац. Первая вставка."));
    await commit(coauthor, "один");
    await sync(coauthor);
    await sh(author, "pull", "-q", "--rebase");
    const seenAt = (await head(deps, author))!;
    marks.files[NOTE] = seenAt;

    write(coauthor, NOTE, TEXT.replace("Второй абзац.", "Второй абзац. Первая вставка. Вторая вставка."));
    await commit(coauthor, "два");
    await sync(coauthor);
    await sh(author, "pull", "-q", "--rebase");

    const { report } = await reportFor(author, marks);
    eq(report.changes.map((c) => c.inserted), [" Вторая вставка."]);
    eq(report.bookmark, seenAt);
  }));

test("git: новая заметка соавтора и переименование — в ленте, без сплошной подсветки", () =>
  withBench(async ({ author, coauthor }) => {
    const marks = await marksOf(author);
    write(coauthor, "InProgress/Статья/Список литературы.md", "# Список литературы\n\nСюда — источники.\n");
    await sh(coauthor, "mv", NOTE, "InProgress/Статья/Обсуждение результатов.md");
    await commit(coauthor, "литература и новое имя");
    await sync(coauthor);
    await sh(author, "pull", "-q", "--rebase");

    const me = makeMe([await identity(deps, author)], []);
    const h = (await head(deps, author))!;
    const reports = await repoReports(deps, author, new LogCache(deps, author), h, marks, me);
    const byPath = Object.fromEntries(reports.map((r) => [r.path, r]));
    const created = byPath["InProgress/Статья/Список литературы.md"];
    ok(created?.created, "новая заметка помечена");
    eq(created.changes.length, 0, "новую заметку целиком не подсвечиваем");
    const renamed = byPath["InProgress/Статья/Обсуждение результатов.md"];
    eq(renamed?.renamedFrom?.path, NOTE);
  }));

test("git: закладка по старому имени переживает переименование", () =>
  withBench(async ({ author, coauthor }) => {
    const marks = await marksOf(author);
    write(coauthor, NOTE, TEXT.replace("Второй абзац.", "Второй абзац. Уже просмотрено."));
    await commit(coauthor, "один");
    await sync(coauthor);
    await sh(author, "pull", "-q", "--rebase");
    marks.files[NOTE] = (await head(deps, author))!;

    await sh(coauthor, "pull", "-q", "--rebase");
    await sh(coauthor, "mv", NOTE, "InProgress/Статья/Итоги.md");
    await commit(coauthor, "переименовал");
    await sync(coauthor);
    await sh(author, "pull", "-q", "--rebase");

    const { report } = await reportFor(author, marks, "InProgress/Статья/Итоги.md");
    eq(report.changes.length, 0, "просмотренная вставка не вернулась");
    eq(report.renamedFrom?.path, NOTE);
  }));

test("git: свои коммиты молчат", () =>
  withBench(async ({ author }) => {
    const marks = await marksOf(author);
    write(author, NOTE, TEXT + "\nМой новый абзац.\n");
    await commit(author, "моё");
    const { report } = await reportFor(author, { ...marks, baseline: marks.baseline });
    eq([report.changes.length, report.foreign.length], [0, 0]);
  }));

/** Соавтор забирает правки слиянием (merge), а не rebase. */
async function mergePull(repo: string) {
  await sh(repo, "pull", "-q", "--no-rebase", "--no-edit");
  await sh(repo, "push", "-q");
}

test("git: слияние соавтора не выдаёт мои правки за его", () =>
  withBench(async ({ author, coauthor }) => {
    const marks = await marksOf(author);
    // Соавтор правит у себя, не забрав моего.
    write(coauthor, NOTE, TEXT.replace("Второй абзац.", "Второй абзац, от соавтора."));
    await commit(coauthor, "его правка");
    // Я тем временем правлю заголовок и отправляю.
    write(author, NOTE, TEXT.replace("# Обсуждение", "# Обсуждение итогов"));
    await commit(author, "мой заголовок");
    await sh(author, "push", "-q");
    // Соавтор забирает слиянием и отправляет; я забираю.
    await mergePull(coauthor);
    await sh(author, "pull", "-q", "--rebase");

    // Его правка сделана параллельно моему последнему коммиту — я её не видел,
    // она показана. Мой заголовок пришёл слиянием соавтора — не подсвечен.
    const { report } = await reportFor(author, await marksOf(author));
    eq(report.changes.map((c) => c.inserted), [", от соавтора"]);

    const { report: fromStart } = await reportFor(author, marks);
    eq(fromStart.changes.map((c) => c.inserted), [", от соавтора"], "от старой закладки — только его правка");
  }));

test("git: закладка переживает слияние, после которого ушла с линии первых родителей", () =>
  withBench(async ({ author, coauthor }) => {
    const marks = await marksOf(author);
    write(coauthor, NOTE, TEXT.replace("Второй абзац.", "Второй абзац. Уже видел."));
    await commit(coauthor, "один");
    await sync(coauthor);
    await sh(author, "pull", "-q", "--rebase");
    let text = TEXT.replace("Второй абзац.", "Второй абзац. Уже видел.");
    // Я отметил просмотренным и сам что-то отправил.
    text = text.replace("# Обсуждение", "# Обсуждение итогов");
    write(author, NOTE, text);
    await commit(author, "мой заголовок");
    await sh(author, "push", "-q");
    marks.files[NOTE] = (await head(deps, author))!;
    // Соавтор правит у себя, не забрав моего, потом сливает.
    write(coauthor, NOTE, TEXT.replace("Второй абзац.", "Второй абзац. Уже видел. Новое."));
    await commit(coauthor, "два");
    await mergePull(coauthor);
    await sh(author, "pull", "-q", "--rebase");

    const { report } = await reportFor(author, marks);
    eq(report.changes.map((c) => c.inserted), [" Новое."], "просмотренное не вернулось, моё не подсвечено");
  }));
