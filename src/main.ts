// ---------------------------------------------------------------------------
// Правки соавтора: чужие правки из git прямо в заметке, пословно, с последнего
// просмотра. Плагин только читает git — синхронизирует папку кто угодно.
//
// Устройство: найденные в хранилище репозитории → раз в 30 секунд и при
// возврате в окно сверяем HEAD → пришло новое — пересчитываем отчёты
// (model.ts), обновляем ленту, точки в проводнике, строку состояния и
// подсветку в открытых заметках (editor.ts).
// ---------------------------------------------------------------------------

import { FileSystemAdapter, MarkdownView, Notice, Plugin, TFile, TFolder } from "obsidian";
import { EditorView } from "@codemirror/view";
import { execFile } from "child_process";
import { existsSync, realpathSync } from "fs";
import * as nodePath from "path";
import { changesField, coauthorExtension, fileOf, navigate, setPayload } from "./editor";
import {
  exists,
  GitDeps,
  head as gitHead,
  identity,
  Identity,
  isAncestor,
  lastCommitBy,
  log,
  LogEntry,
  recentAuthors,
  toplevel,
} from "./git";
import { authors, Bookmarks, FileReport, isMine, isNote, latest, LogCache, makeMe, Me, repoReports } from "./model";
import { buildPayload, Payload } from "./payload";
import { DEFAULT_SETTINGS, Settings, SettingsTab } from "./settings";
import { changes, notes, S, setLanguage } from "./strings";
import { SummaryModal } from "./summary";
import { ChangesView, FeedItem, feedMeta, SeenItem, seenMeta, VIEW_TYPE } from "./view";

interface RepoState {
  baseline: string;
  files: Record<string, string>;
  lastHead: string;
}

interface SeenRecord {
  path: string;
  count: number;
  at: number;
}

interface Stored {
  settings: Settings;
  repos: Record<string, RepoState>;
  recent: SeenRecord[];
}

interface Repo {
  /** Путь от корня хранилища, "" — корень. */
  rel: string;
  abs: string;
  id: Identity;
  coauthors: string[];
  head: string | null;
  reports: FileReport[];
}

const POLL_MS = 30_000;
const GIT_CANDIDATES = ["git", "/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git", "C:\\Program Files\\Git\\cmd\\git.exe"];

export default class CoauthorChanges extends Plugin {
  settings: Settings = { ...DEFAULT_SETTINGS };
  private stored: Stored = { settings: this.settings, repos: {}, recent: [] };
  private repos: Repo[] = [];
  private gitBin = "git";
  private gitOk = false;
  private statusEl: HTMLElement | null = null;
  private busy: Promise<void> = Promise.resolve();
  /** Отмеченные в этом сеансе: путь → закладка до отметки (для «Показать снова»). */
  private sessionSeen = new Map<string, { prev: string | undefined; count: number }>();

  private deps: GitDeps = {
    run: (args, cwd) =>
      new Promise((resolve) =>
        execFile(
          this.gitBin,
          args,
          { cwd, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" } },
          (error, stdout, stderr) => {
            const code = error ? (typeof (error as { code?: unknown }).code === "number" ? Number((error as { code?: unknown }).code) : 1) : 0;
            resolve({ code, stdout: String(stdout), stderr: String(stderr) });
          },
        ),
      ),
  };

  async onload(): Promise<void> {
    await this.loadStored();
    setLanguage(this.settings.language);

    this.registerEditorExtension(
      coauthorExtension({
        request: (view) => this.updateEditor(view),
        markSeen: (path) => void this.markSeen(path),
        unsee: (path) => void this.unsee(path),
        openSummary: (view) => new SummaryModal(this.app, view).open(),
      }),
    );
    this.registerView(VIEW_TYPE, (leaf) => new ChangesView(leaf, this));
    this.addRibbonIcon("git-compare", S.viewTitle, () => void this.openView());

    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("cc-status", "mod-clickable");
    this.statusEl.addEventListener("click", () => void this.openView());
    this.statusEl.hide();

    this.addCommand({ id: "open-view", name: S.cmdOpenView, callback: () => void this.openView() });
    this.addCommand({
      id: "next-change",
      name: S.cmdNext,
      editorCheckCallback: (checking, _editor, view) => this.withCm(view, checking, (cm) => navigate(cm, 1)),
    });
    this.addCommand({
      id: "prev-change",
      name: S.cmdPrev,
      editorCheckCallback: (checking, _editor, view) => this.withCm(view, checking, (cm) => navigate(cm, -1)),
    });
    this.addCommand({
      id: "mark-seen",
      name: S.cmdMarkSeen,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const has = !!file && !!this.reportFor(file.path);
        if (has && !checking) void this.markSeen(file!.path);
        return has;
      },
    });
    this.addCommand({ id: "mark-all-seen", name: S.cmdMarkAll, callback: () => void this.markAllSeen() });
    this.addCommand({ id: "refresh", name: S.cmdRefresh, callback: () => void this.queue(() => this.refreshAll(true)) });

    this.addSettingTab(new SettingsTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      void this.queue(async () => {
        await this.discover();
        await this.refreshAll(true);
      });
      this.registerEvent(this.app.workspace.on("file-open", () => this.onFileOpen()));
      this.registerEvent(
        this.app.workspace.on("active-leaf-change", () => {
          this.renderViews();
          this.decorateExplorer();
        }),
      );
      // Проводник в свёрнутой панели загружается лениво — рисуем точки, когда он появится.
      this.registerEvent(this.app.workspace.on("layout-change", () => window.setTimeout(() => this.decorateExplorer(), 300)));
      this.registerInterval(window.setInterval(() => void this.queue(() => this.poll()), POLL_MS));
      this.registerDomEvent(window, "focus", () => void this.queue(() => this.poll()));
    });
  }

  onunload(): void {
    for (const cm of this.editors().map((e) => e.cm)) cm.dispatch({ effects: setPayload.of(null) });
    document.querySelectorAll(".cc-explorer-mark").forEach((el) => el.remove());
  }

  // -------------------------------------------------------------------------
  // Хранение
  // -------------------------------------------------------------------------

  private async loadStored() {
    const raw = ((await this.loadData()) ?? {}) as Partial<Stored>;
    this.settings = { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) };
    this.stored = { settings: this.settings, repos: raw.repos ?? {}, recent: raw.recent ?? [] };
  }

  private async persist() {
    this.stored.settings = this.settings;
    await this.saveData(this.stored);
  }

  async saveSettings(refresh: boolean): Promise<void> {
    await this.persist();
    if (refresh) {
      await this.queue(async () => {
        await this.discover();
        await this.refreshAll(false);
      });
    } else {
      this.updateEditors();
    }
  }

  /** Сменили язык в настройках — перерисовать всё, что уже на экране. */
  async applyLanguage(): Promise<void> {
    setLanguage(this.settings.language);
    await this.persist();
    for (const { cm } of this.editors()) cm.dispatch({ effects: setPayload.of(null) });
    this.updateAll();
  }

  /** Всё, что трогает git и состояние, — по очереди: опрос не обгонит отметку. */
  private queue(job: () => Promise<void>): Promise<void> {
    this.busy = this.busy.then(job).catch((e) => console.error("[coauthor-changes]", e));
    return this.busy;
  }

  // -------------------------------------------------------------------------
  // Репозитории
  // -------------------------------------------------------------------------

  private basePath(): string {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
  }

  private async resolveGit(): Promise<boolean> {
    const candidates = [this.settings.gitPath, ...GIT_CANDIDATES].filter(Boolean);
    for (const bin of candidates) {
      const ok = await new Promise<boolean>((resolve) => execFile(bin, ["--version"], (error) => resolve(!error)));
      if (ok) {
        this.gitBin = bin;
        return true;
      }
    }
    return false;
  }

  private async discover() {
    this.gitOk = await this.resolveGit();
    this.repos = [];
    if (!this.gitOk) {
      new Notice(S.gitMissing, 10_000);
      return;
    }
    const base = this.basePath();
    if (!base) return;
    const rels: string[] = [];
    if (existsSync(nodePath.join(base, ".git"))) rels.push("");
    for (const f of this.app.vault.getAllLoadedFiles()) {
      if (f instanceof TFolder && !f.isRoot() && existsSync(nodePath.join(base, f.path, ".git"))) rels.push(f.path);
    }
    for (const rel of rels) {
      const abs = nodePath.join(base, rel);
      const top = await toplevel(this.deps, abs);
      if (!top || !samePath(top, abs)) continue;
      const id = await identity(this.deps, abs);
      const me = this.meFor(id);
      const coauthors = (await recentAuthors(this.deps, abs))
        .filter((a) => !isMine(me, a))
        .map((a) => a.author);
      this.repos.push({ rel, abs, id, coauthors, head: null, reports: [] });
    }
    // Длинные пути первыми: заметка из вложенной папки с git принадлежит ей, а не корню хранилища.
    this.repos.sort((a, b) => b.rel.length - a.rel.length);
  }

  private meFor(id: Identity): Me {
    const aliases = this.settings.aliases.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    return makeMe([id], aliases);
  }

  private enabled(): Repo[] {
    return this.repos.filter((r) => !this.settings.disabledRepos.includes(r.rel));
  }

  private repoFor(path: string): Repo | undefined {
    return this.enabled().find((r) => r.rel === "" || path.startsWith(`${r.rel}/`));
  }

  private relIn(repo: Repo, path: string): string {
    return repo.rel ? path.slice(repo.rel.length + 1) : path;
  }

  private vaultPath(repo: Repo, rel: string): string {
    return repo.rel ? `${repo.rel}/${rel}` : rel;
  }

  private reportFor(path: string): FileReport | undefined {
    const repo = this.repoFor(path);
    if (!repo) return undefined;
    const rel = this.relIn(repo, path);
    return repo.reports.find((r) => r.path === rel);
  }

  /** Состояние репозитория; при первой встрече смотрим с моего последнего коммита. */
  private async stateOf(repo: Repo, head: string): Promise<RepoState> {
    let state = this.stored.repos[repo.rel];
    if (!state || !(await exists(this.deps, repo.abs, state.baseline))) {
      const me = this.meFor(repo.id);
      const baseline = (await lastCommitBy(this.deps, repo.abs, (e) => isMine(me, e))) ?? head;
      state = { baseline, files: state?.files ?? {}, lastHead: state?.lastHead ?? head };
      this.stored.repos[repo.rel] = state;
    }
    return state;
  }

  private async refreshRepo(repo: Repo, notify: boolean) {
    const head = await gitHead(this.deps, repo.abs);
    repo.head = head;
    if (!head) {
      repo.reports = [];
      return;
    }
    const state = await this.stateOf(repo, head);
    const me = this.meFor(repo.id);

    if (notify && state.lastHead && state.lastHead !== head && this.settings.notify) {
      if ((await exists(this.deps, repo.abs, state.lastHead)) && (await isAncestor(this.deps, repo.abs, state.lastHead, head))) {
        // Все пришедшие коммиты, не только по первому родителю: у соавтора, который забирает правки слиянием, мои
        // правки приходят влитой веткой его слияния. Сами слияния не считаем.
        const incoming = (await log(this.deps, repo.abs, `${state.lastHead}..${head}`, false)).filter(
          (e) => !isMine(me, e) && e.parents.length < 2,
        );
        if (incoming.length) this.pendingNotice.push({ repo, incoming });
      }
    }
    state.lastHead = head;

    const logs = new LogCache(this.deps, repo.abs);
    const marks: Bookmarks = { baseline: state.baseline, baselineTime: await logs.time(state.baseline), files: state.files };
    repo.reports = await repoReports(this.deps, repo.abs, logs, head, marks, me);
  }

  private pendingNotice: { repo: Repo; incoming: LogEntry[] }[] = [];

  private async refreshAll(notify: boolean) {
    if (!this.gitOk) return;
    for (const repo of this.enabled()) await this.refreshRepo(repo, notify);
    await this.persist();
    this.showNotices();
    this.updateAll();
  }

  private async poll() {
    if (!this.gitOk) return;
    let changed = false;
    for (const repo of this.enabled()) {
      const head = await gitHead(this.deps, repo.abs);
      if (head !== repo.head) {
        await this.refreshRepo(repo, true);
        changed = true;
      }
    }
    if (changed) {
      await this.persist();
      this.showNotices();
      this.updateAll();
    }
  }

  // -------------------------------------------------------------------------
  // Отметки
  // -------------------------------------------------------------------------

  private async markSeen(path: string) {
    await this.markSeenMany([path]);
  }

  /** Отметить несколько заметок разом — из шапки папки в ленте. */
  async markSeenMany(paths: string[]): Promise<void> {
    await this.queue(async () => {
      let any = false;
      for (const path of paths) any = (await this.markOne(path)) || any;
      if (!any) return;
      await this.persist();
      this.updateAll();
    });
  }

  private async markOne(path: string): Promise<boolean> {
    const repo = this.repoFor(path);
    const report = this.reportFor(path);
    if (!repo || !report || !repo.head) return false;
    const state = await this.stateOf(repo, repo.head);
    const rel = this.relIn(repo, path);
    this.sessionSeen.set(path, { prev: state.files[rel], count: report.changes.length });
    state.files[rel] = repo.head;
    this.remember(path, report.changes.length);
    repo.reports = repo.reports.filter((r) => r.path !== rel);
    return true;
  }

  private async unsee(path: string) {
    await this.queue(async () => {
      const repo = this.repoFor(path);
      const seen = this.sessionSeen.get(path);
      if (!repo || !seen || !repo.head) return;
      const state = await this.stateOf(repo, repo.head);
      const rel = this.relIn(repo, path);
      if (seen.prev === undefined) delete state.files[rel];
      else state.files[rel] = seen.prev;
      this.sessionSeen.delete(path);
      this.stored.recent = this.stored.recent.filter((r) => r.path !== path);
      await this.refreshRepo(repo, false);
      await this.persist();
      this.updateAll();
    });
  }

  async markAllSeen(): Promise<void> {
    await this.queue(async () => {
      for (const repo of this.enabled()) {
        if (!repo.head) continue;
        const state = await this.stateOf(repo, repo.head);
        for (const r of repo.reports) {
          const path = this.vaultPath(repo, r.path);
          this.sessionSeen.set(path, { prev: state.files[r.path], count: r.changes.length });
          state.files[r.path] = repo.head;
          this.remember(path, r.changes.length);
        }
        repo.reports = [];
      }
      await this.persist();
      this.updateAll();
    });
  }

  private remember(path: string, count: number) {
    this.stored.recent = [{ path, count, at: Math.floor(Date.now() / 1000) }, ...this.stored.recent.filter((r) => r.path !== path)].slice(0, 5);
  }

  // -------------------------------------------------------------------------
  // Отображение
  // -------------------------------------------------------------------------

  private updateAll() {
    this.updateEditors();
    this.renderViews();
    this.updateStatus();
    this.decorateExplorer();
  }

  private editors(): { path: string; cm: EditorView }[] {
    const out: { path: string; cm: EditorView }[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || !view.file) continue;
      const cm = (view.editor as unknown as { cm?: EditorView }).cm;
      if (cm) out.push({ path: view.file.path, cm });
    }
    return out;
  }

  private payloadFor(path: string, text: string): Payload | null {
    const report = this.reportFor(path);
    const opts = { deletedMode: this.settings.deletedMode, summaryThreshold: this.settings.summaryThreshold };
    if (report) return buildPayload(path, report, text, { ...opts, seen: false });
    if (this.sessionSeen.has(path) && this.repoFor(path)) {
      return { path, seen: true, who: "", commits: 0, since: null, created: null, inserts: [], deletions: [], groups: [], notes: [], deletedMode: opts.deletedMode, summary: false };
    }
    return null;
  }

  private updateEditors() {
    for (const { cm } of this.editors()) this.updateEditor(cm);
  }

  private updateEditor(cm: EditorView) {
    const path = fileOf(cm);
    const payload = path ? this.payloadFor(path, cm.state.doc.toString()) : null;
    const had = cm.state.field(changesField, false)?.payload;
    if (!payload && !had) return;
    cm.dispatch({ effects: setPayload.of(payload) });
  }

  private onFileOpen() {
    // «Просмотрено» живёт, пока заметка открыта; открыл заново — плашки нет.
    const open = new Set(this.editors().map((e) => e.path));
    for (const path of [...this.sessionSeen.keys()]) if (!open.has(path)) this.sessionSeen.delete(path);
    this.updateEditors();
    this.renderViews();
  }

  private withCm(view: MarkdownView | unknown, checking: boolean, fn: (cm: EditorView) => boolean): boolean {
    if (!(view instanceof MarkdownView)) return false;
    const cm = (view.editor as unknown as { cm?: EditorView }).cm;
    const p = cm?.state.field(changesField, false)?.payload;
    const can = !!cm && !!p && !p.seen && p.groups.length > 0;
    if (can && !checking) fn(cm!);
    return can;
  }

  private allReports(): { repo: Repo; report: FileReport; path: string }[] {
    return this.enabled()
      .flatMap((repo) => repo.reports.map((report) => ({ repo, report, path: this.vaultPath(repo, report.path) })))
      .sort((a, b) => latest(b.report) - latest(a.report));
  }

  feed(): { unseen: FeedItem[]; seen: SeenItem[] } {
    const active = this.app.workspace.getActiveFile()?.path;
    const strip = this.enabled().length === 1 ? this.enabled()[0].rel : "";
    const unseen = this.allReports().map(({ report, path }) => ({
      path,
      title: baseName(path),
      folder: folderOf(path),
      folderLabel: folderLabel(folderOf(path), strip),
      kind: (report.deleted ? "deleted" : report.created ? "new" : "edited") as FeedItem["kind"],
      badge: report.deleted ? S.deletedTag : report.created ? S.newTag : report.changes.length ? String(report.changes.length) : S.renamedTag,
      meta: feedMeta(authors(report).join(", "), report.foreign.map((c) => c.time), path === active),
      deleted: !!report.deleted,
      isOpen: path === active,
    }));
    const seen = this.stored.recent
      .filter((r) => this.app.vault.getAbstractFileByPath(r.path) instanceof TFile && !unseen.some((u) => u.path === r.path))
      .map((r) => ({ path: r.path, title: baseName(r.path), meta: seenMeta(r.count, r.at) }));
    return { unseen, seen };
  }

  private renderViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof ChangesView) leaf.view.render();
    }
  }

  private updateStatus() {
    if (!this.statusEl) return;
    const all = this.allReports().filter((r) => !r.report.deleted);
    if (!all.length) {
      this.statusEl.hide();
      return;
    }
    const who = [...new Set(all.flatMap((r) => authors(r.report)))];
    this.statusEl.setText(`✎ ${who.length === 1 ? who[0] : S.coauthors}: ${notes(all.length)}`);
    this.statusEl.setAttr("aria-label", S.cmdOpenView);
    this.statusEl.show();
  }

  private decorateExplorer() {
    const marks = new Map<string, "dot" | "new">();
    for (const { report, path } of this.allReports()) {
      if (!report.deleted) marks.set(path, report.created ? "new" : "dot");
    }
    for (const leaf of this.app.workspace.getLeavesOfType("file-explorer")) {
      // fileItems — не публичный API проводника; нет его — просто без точек.
      const view = leaf.view as unknown as { containerEl: HTMLElement; fileItems?: Record<string, { selfEl?: HTMLElement }> };
      view.containerEl.querySelectorAll(".cc-explorer-mark").forEach((el) => el.remove());
      if (!view.fileItems) continue;
      for (const [path, kind] of marks) {
        const el = view.fileItems[path]?.selfEl;
        if (!el) continue;
        const mark = el.createSpan({
          cls: `cc-explorer-mark cc-explorer-${kind}`,
          attr: { "aria-label": kind === "new" ? S.explorerNew : S.explorerDot },
        });
        if (kind === "new") mark.setText(S.newTag);
      }
    }
  }

  private showNotices() {
    const pending = this.pendingNotice;
    this.pendingNotice = [];
    for (const { repo, incoming } of pending) {
      const who = [...new Set(incoming.map((e) => e.author))].join(", ");
      const touched = [...new Set(incoming.flatMap((e) => e.files.map((f) => f.path)).filter(isNote))].filter((rel) =>
        repo.reports.some((r) => r.path === rel),
      );
      const frag = document.createDocumentFragment();
      const box = frag.createDiv("cc-notice");
      box.createDiv({ cls: "cc-notice-title", text: S.notifyTitle(who) });
      box.createDiv({
        cls: "cc-notice-meta",
        text: S.notifyMeta(repo.rel || S.vault, incoming.length),
      });
      const names = touched.map(baseName);
      for (const rel of touched.slice(0, 5)) {
        const report = repo.reports.find((r) => r.path === rel);
        const row = box.createDiv("cc-notice-row");
        const name = baseName(rel);
        const twin = names.filter((n) => n === name).length > 1;
        row.createSpan({ text: twin ? `${name} (${folderLabel(folderOf(rel), "")})` : name });
        row.createSpan({
          cls: "cc-notice-count",
          text: report?.created ? S.newTag : report?.deleted ? S.deletedTag : report ? changes(report.changes.length) : "",
        });
      }
      if (touched.length > 5) box.createDiv({ cls: "cc-notice-row", text: S.notifyMore(touched.length - 5) });
      const btn = box.createEl("button", { cls: "mod-cta", text: S.openFeed });
      btn.addEventListener("click", () => void this.openView());
      new Notice(frag, 15_000);
    }
  }

  async openView(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      const right = this.app.workspace.getRightLeaf(false);
      if (!right) return;
      await right.setViewState({ type: VIEW_TYPE, active: true });
      leaf = right;
    }
    this.app.workspace.revealLeaf(leaf);
  }

  async openNote(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file);
  }

  // Для окна настроек.
  identities(): Identity[] {
    const seen = new Map<string, Identity>();
    for (const r of this.repos) seen.set(`${r.id.name}<${r.id.email}>`, r.id);
    return [...seen.values()];
  }

  repoList(): { rel: string; desc: string }[] {
    return [...this.repos]
      .sort((a, b) => a.rel.localeCompare(b.rel))
      .map((r) => {
        const unseen = r.reports.length;
        const co = r.coauthors.length ? S.repoCoauthors(r.coauthors.join(", ")) : S.repoSilent;
        return { rel: r.rel, desc: unseen ? `${co} · ${S.repoUnseen(unseen)}` : co };
      });
  }
}

function baseName(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.md$/i, "");
}

function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** «…/monthly_report / 2026-11»: две последние папки, без общего префикса репозитория. */
export function folderLabel(folder: string, strip: string): string {
  let f = folder;
  if (strip && (f === strip || f.startsWith(`${strip}/`))) f = f.slice(strip.length).replace(/^\//, "");
  if (!f) return strip || S.rootFolder;
  const parts = f.split("/");
  return (parts.length > 2 ? "…/" : "") + parts.slice(-2).join(" / ");
}

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return nodePath.resolve(a) === nodePath.resolve(b);
  }
}
