// ---------------------------------------------------------------------------
// Чтение истории git. Плагин ничего не коммитит, не забирает и не отправляет:
// синхронизирует папку кто угодно (свой скрипт, Obsidian Git, терминал),
// а мы только смотрим, что уже пришло.
//
// Команды приходят снаружи (GitDeps): в Obsidian это child_process, в тестах —
// то же самое на временных репозиториях.
// ---------------------------------------------------------------------------

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface GitDeps {
  run(args: string[], cwd: string): Promise<RunResult>;
}

export interface FileChange {
  /** M, A, D, R (переименование), C (копия), T. */
  status: string;
  path: string;
  /** Для переименования — откуда. */
  oldPath?: string;
}

export interface LogEntry {
  hash: string;
  /** Родители: у слияния их два и больше. */
  parents: string[];
  author: string;
  email: string;
  time: number;
  subject: string;
  files: FileChange[];
}

export interface Identity {
  name: string;
  email: string;
}

async function git(deps: GitDeps, cwd: string, ...args: string[]): Promise<RunResult> {
  return deps.run(["-c", "core.quotepath=false", ...args], cwd);
}

/** Корень репозитория, в котором лежит папка, или null. */
export async function toplevel(deps: GitDeps, dir: string): Promise<string | null> {
  const r = await git(deps, dir, "rev-parse", "--show-toplevel");
  return r.code === 0 ? r.stdout.trim() : null;
}

export async function head(deps: GitDeps, cwd: string): Promise<string | null> {
  const r = await git(deps, cwd, "rev-parse", "-q", "--verify", "HEAD");
  return r.code === 0 ? r.stdout.trim() : null;
}

export async function identity(deps: GitDeps, cwd: string): Promise<Identity> {
  const name = await git(deps, cwd, "config", "user.name");
  const email = await git(deps, cwd, "config", "user.email");
  return { name: name.stdout.trim(), email: email.stdout.trim() };
}

/** Есть ли коммит в репозитории (история могла быть переписана). */
export async function exists(deps: GitDeps, cwd: string, rev: string): Promise<boolean> {
  return (await git(deps, cwd, "cat-file", "-e", `${rev}^{commit}`)).code === 0;
}

export async function isAncestor(deps: GitDeps, cwd: string, ancestor: string, of: string): Promise<boolean> {
  return (await git(deps, cwd, "merge-base", "--is-ancestor", ancestor, of)).code === 0;
}

export async function commitTime(deps: GitDeps, cwd: string, rev: string): Promise<number | null> {
  const r = await git(deps, cwd, "show", "-s", "--format=%at", rev);
  return r.code === 0 ? Number(r.stdout.trim()) : null;
}

/** Текст файла в коммите или null, если файла там нет. */
export async function show(deps: GitDeps, cwd: string, rev: string, path: string): Promise<string | null> {
  const r = await git(deps, cwd, "show", `${rev}:${path}`);
  return r.code === 0 ? r.stdout : null;
}

const RS = "\x1e";
const US = "\x1f";

export function parseLog(out: string): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const record of out.split(RS)) {
    if (!record.trim()) continue;
    const [meta, ...rest] = record.replace(/^\n+/, "").split("\n");
    const [hash, parents, author, email, time, subject] = meta.split(US);
    const files: FileChange[] = [];
    for (const line of rest) {
      if (!line.trim()) continue;
      const cols = line.split("\t");
      const status = cols[0].charAt(0);
      if ((status === "R" || status === "C") && cols.length >= 3) files.push({ status, oldPath: cols[1], path: cols[2] });
      else if (cols.length >= 2) files.push({ status, path: cols[1] });
    }
    entries.push({ hash, parents: (parents ?? "").split(" ").filter(Boolean), author, email, time: Number(time), subject: subject ?? "", files });
  }
  return entries;
}

/**
 * Коммиты диапазона от старых к новым, по первому родителю. Слияние (соавтор
 * забирает правки через merge) приходит одним шагом — его разницу с первым
 * родителем; чьё в ней — решает sideCommits.
 */
export async function log(deps: GitDeps, cwd: string, range: string, firstParent = true): Promise<LogEntry[]> {
  const r = await git(
    deps,
    cwd,
    "log",
    ...(firstParent ? ["--first-parent"] : []),
    "--reverse",
    "--name-status",
    "-M",
    `--format=${RS}%H${US}%P${US}%an${US}%ae${US}%at${US}%s`,
    range,
  );
  return r.code === 0 ? parseLog(r.stdout) : [];
}

/** Авторы последних коммитов — для подписи «соавторы: …» в настройках. */
export async function recentAuthors(deps: GitDeps, cwd: string, n = 300): Promise<{ author: string; email: string }[]> {
  const r = await git(deps, cwd, "log", "-n", String(n), `--format=%an${US}%ae`);
  if (r.code !== 0) return [];
  const seen = new Map<string, { author: string; email: string }>();
  for (const line of r.stdout.split("\n")) {
    const [author, email] = line.split(US);
    if (author && !seen.has(email ?? author)) seen.set(email ?? author, { author, email: email ?? "" });
  }
  return [...seen.values()];
}

export interface CommitMeta {
  hash: string;
  author: string;
  email: string;
  time: number;
  subject: string;
}

/**
 * Коммиты влитой ветки слияния, тронувшие файл: то, что есть во втором
 * родителе и нет в первом. По ним видно, чьи правки принесло слияние.
 */
export async function sideCommits(deps: GitDeps, cwd: string, first: string, second: string, paths: string[]): Promise<CommitMeta[]> {
  const r = await git(deps, cwd, "log", `--format=%H${US}%an${US}%ae${US}%at${US}%s`, `${first}..${second}`, "--", ...paths);
  if (r.code !== 0) return [];
  return r.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [hash, author, email, time, subject] = line.split(US);
      return { hash, author, email, time: Number(time), subject: subject ?? "" };
    });
}

/** Последний коммит, автор которого — «я» (по любому из имён и адресов). */
export async function lastCommitBy(deps: GitDeps, cwd: string, isMine: (e: { author: string; email: string }) => boolean): Promise<string | null> {
  // Не только по первому родителю: мой коммит мог уйти во влитую ветку чужого слияния.
  const r = await git(deps, cwd, "log", "-n", "500", `--format=%H${US}%an${US}%ae`);
  if (r.code !== 0) return null;
  for (const line of r.stdout.split("\n")) {
    const [hash, author, email] = line.split(US);
    if (hash && isMine({ author, email })) return hash;
  }
  return null;
}
