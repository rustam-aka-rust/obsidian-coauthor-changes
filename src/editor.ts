// ---------------------------------------------------------------------------
// Редактор: подсветка правок и плашка над заметкой.
//
// Файл не меняется — только декорации CodeMirror. Плашка — верхняя панель
// редактора (showPanel), поэтому не уезжает при прокрутке и не попадает в
// текст. Позиции едут за моими правками сами: на каждое изменение документа
// данные сдвигаются через tr.changes.
// ---------------------------------------------------------------------------

import { ChangeDesc, EditorState, Extension, Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, Panel, showPanel, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { editorInfoField, setIcon } from "obsidian";
import { wordCount } from "./core/diff";
import { Payload } from "./payload";
import { bannerText, S, when, words } from "./strings";

export interface BannerApi {
  /** Редактор открыл заметку (или Obsidian пересоздал его состояние) — дай данные. */
  request(view: EditorView): void;
  markSeen(path: string): void;
  unsee(path: string): void;
  openSummary(view: EditorView): void;
}

interface FieldValue {
  payload: Payload | null;
  current: number;
  expanded: Set<number>;
  deco: DecorationSet;
}

export const setPayload = StateEffect.define<Payload | null>();
export const setCurrent = StateEffect.define<number>();
export const setExpanded = StateEffect.define<{ index: number; on: boolean }>();

function mapPayload(p: Payload, changes: ChangeDesc): Payload {
  return {
    ...p,
    inserts: p.inserts
      .map((r) => ({ ...r, from: changes.mapPos(r.from, 1), to: changes.mapPos(r.to, -1) }))
      .filter((r) => r.to > r.from),
    deletions: p.deletions.map((d) => ({ ...d, at: changes.mapPos(d.at, -1) })),
    groups: p.groups.map((g) => {
      const from = changes.mapPos(g.from, -1);
      return { ...g, from, to: Math.max(from, changes.mapPos(g.to, -1)) };
    }),
  };
}

class DeletionWidget extends WidgetType {
  constructor(
    readonly index: number,
    readonly text: string,
    readonly tip: string,
    readonly chip: boolean,
    readonly block: boolean,
    readonly expanded: boolean,
    readonly current: boolean,
    readonly beforeInsert: boolean,
  ) {
    super();
  }

  eq(o: DeletionWidget): boolean {
    return (
      o.index === this.index &&
      o.text === this.text &&
      o.chip === this.chip &&
      o.block === this.block &&
      o.expanded === this.expanded &&
      o.current === this.current &&
      o.beforeInsert === this.beforeInsert
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement(this.block ? "div" : "span");
    wrap.className = `cc-del-wrap${this.block ? " cc-del-block" : ""}${this.current ? " cc-current" : ""}${this.beforeInsert ? " cc-del-before-ins" : ""}`;
    const text = this.text.replace(/\n+$/, "");
    if (this.chip) {
      const label = this.text.includes("\n") ? S.deletedParagraph : S.deletedText;
      const btn = wrap.createEl("button", {
        cls: "cc-del-chip",
        text: `${label} · ${words(wordCount(this.text))} · ${this.expanded ? S.collapse : S.expand}`,
        attr: { "aria-expanded": String(this.expanded), title: this.tip },
      });
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        view.dispatch({ effects: setExpanded.of({ index: this.index, on: !this.expanded }) });
      });
      if (this.expanded) wrap.createEl(this.block ? "div" : "span", { cls: "cc-del", text, attr: { title: this.tip } });
    } else {
      wrap.createEl("span", { cls: "cc-del", text, attr: { title: this.tip } });
    }
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function build(v: Omit<FieldValue, "deco">, state: EditorState): DecorationSet {
  const p = v.payload;
  if (!p || p.seen) return Decoration.none;
  const len = state.doc.length;
  const ranges: Range<Decoration>[] = [];
  const lines = new Map<number, string>();
  const markLines = (from: number, to: number, cls: string) => {
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos);
      if (!lines.has(line.from) || cls === "cc-line") lines.set(line.from, cls);
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  };

  for (const ins of p.inserts) {
    if (ins.to <= ins.from || ins.to > len) continue;
    ranges.push(
      Decoration.mark({
        class: `cc-ins${ins.group === v.current ? " cc-current" : ""}`,
        attributes: { title: ins.title },
      }).range(ins.from, ins.to),
    );
    markLines(ins.from, Math.max(ins.from, ins.to - 1), "cc-line");
  }

  p.deletions.forEach((d, i) => {
    if (d.at > len || p.deletedMode === "hide") return;
    const multi = d.text.includes("\n");
    const line = state.doc.lineAt(d.at);
    const block = multi && d.at === line.from;
    const chip = p.deletedMode === "collapse" && (multi || d.text.length > 80);
    ranges.push(
      Decoration.widget({
        widget: new DeletionWidget(i, d.text, d.title, chip, block, v.expanded.has(i), d.group === v.current, d.beforeInsert),
        block,
        side: -1,
      }).range(block ? line.from : d.at),
    );
    if (!block) markLines(d.at, d.at, "cc-line cc-line-del");
  });

  for (const [from, cls] of lines) ranges.push(Decoration.line({ class: cls }).range(from));
  return Decoration.set(ranges, true);
}

export const changesField = StateField.define<FieldValue>({
  create: () => ({ payload: null, current: 0, expanded: new Set(), deco: Decoration.none }),
  update(v, tr) {
    let { payload, current, expanded } = v;
    let dirty = false;
    if (tr.docChanged && payload) {
      payload = mapPayload(payload, tr.changes);
      dirty = true;
    }
    for (const e of tr.effects) {
      if (e.is(setPayload)) {
        const same = !!payload && !!e.value && payload.path === e.value.path;
        payload = e.value;
        if (!same) {
          current = 0;
          expanded = new Set();
        } else {
          current = Math.min(current, Math.max(0, (e.value?.groups.length ?? 1) - 1));
        }
        dirty = true;
      } else if (e.is(setCurrent)) {
        current = e.value;
        dirty = true;
      } else if (e.is(setExpanded)) {
        expanded = new Set(expanded);
        if (e.value.on) expanded.add(e.value.index);
        else expanded.delete(e.value.index);
        dirty = true;
      }
    }
    if (!dirty) return v;
    const next = { payload, current, expanded };
    return { ...next, deco: build(next, tr.state) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

/** Перейти к следующей (dir = 1) или предыдущей (-1) правке. */
export function navigate(view: EditorView, dir: 1 | -1 | 0): boolean {
  const v = view.state.field(changesField, false);
  const p = v?.payload;
  if (!v || !p || p.seen || !p.groups.length) return false;
  const n = p.groups.length;
  const next = (v.current + dir + n) % n;
  const g = p.groups[next];
  const effects: StateEffect<unknown>[] = [setCurrent.of(next), EditorView.scrollIntoView(g.from, { y: "center" })];
  p.deletions.forEach((d, i) => {
    if (d.group === next && !v.expanded.has(i)) effects.push(setExpanded.of({ index: i, on: true }));
  });
  view.dispatch({ effects });
  return true;
}

function iconButton(parent: HTMLElement, icon: string, label: string, onClick: () => void): HTMLButtonElement {
  const btn = parent.createEl("button", { cls: "cc-icon-btn clickable-icon", attr: { "aria-label": label } });
  setIcon(btn, icon);
  btn.addEventListener("click", onClick);
  return btn;
}

function renderBanner(dom: HTMLElement, v: FieldValue, view: EditorView, api: BannerApi) {
  dom.empty();
  const p = v.payload;
  if (!p) return;
  dom.toggleClass("cc-banner-seen", p.seen);

  if (p.seen) {
    const row = dom.createDiv("cc-banner-row");
    setIcon(row.createSpan("cc-banner-icon"), "check");
    row.createSpan({ cls: "cc-banner-text", text: S.seenBanner });
    row.createEl("button", { text: S.showAgain }).addEventListener("click", () => api.unsee(p.path));
    return;
  }

  const row = dom.createDiv("cc-banner-row");
  const text = row.createDiv("cc-banner-text");
  text.createEl("strong", { text: p.who });
  if (p.created) text.appendText(`: ${S.newNote(when(p.created.time))}`);
  else if (p.groups.length) text.appendText(`: ${bannerText(p.groups.length, p.commits, p.since)}`);
  else text.appendText(`: ${S.noteChanged}`);

  const actions = row.createDiv("cc-banner-actions");
  if (p.groups.length) {
    iconButton(actions, "chevron-left", S.prev, () => navigate(view, -1));
    iconButton(actions, "chevron-right", S.next, () => navigate(view, 1));
  }
  if (p.summary) actions.createEl("button", { text: S.openSummary }).addEventListener("click", () => api.openSummary(view));
  actions.createEl("button", { cls: "mod-cta", text: S.markSeen }).addEventListener("click", () => api.markSeen(p.path));

  if (p.groups.length) {
    const g = p.groups[Math.min(v.current, p.groups.length - 1)];
    dom.createDiv({
      cls: "cc-banner-meta",
      text: S.meta(Math.min(v.current, p.groups.length - 1) + 1, p.groups.length, S.kind[g.kind], g.commit.subject, when(g.commit.time)),
    });
  }
  for (const note of p.notes) dom.createDiv({ cls: "cc-banner-note", text: note });
}

function bannerPanel(api: BannerApi): Extension {
  const ctor = (view: EditorView): Panel => {
    const dom = document.createElement("div");
    dom.className = "cc-banner";
    let shown: FieldValue | undefined;
    const render = (state: EditorState) => {
      const v = state.field(changesField, false);
      if (!v || v === shown) return;
      // Подсветка едет за набором текста — плашку перерисовываем, только когда
      // поменялось то, что на ней написано.
      if (shown && shown.payload === v.payload && shown.current === v.current) {
        shown = v;
        return;
      }
      if (shown && v.payload && shown.payload && !v.payload.seen && sameBanner(shown, v)) {
        shown = v;
        return;
      }
      shown = v;
      renderBanner(dom, v, view, api);
    };
    render(view.state);
    return { dom, top: true, update: (u) => render(u.state) };
  };
  return showPanel.from(changesField, (v) => (v.payload ? ctor : null));
}

/** Набор текста сдвигает позиции, но не меняет того, что написано на плашке. */
function sameBanner(a: FieldValue, b: FieldValue): boolean {
  const p = a.payload!;
  const q = b.payload!;
  const pg = p.groups[a.current];
  const qg = q.groups[b.current];
  return (
    a.current === b.current &&
    pg?.kind === qg?.kind &&
    pg?.commit.hash === qg?.commit.hash &&
    p.commits === q.commits &&
    p.since === q.since &&
    p.created?.hash === q.created?.hash &&
    p.seen === q.seen &&
    p.path === q.path &&
    p.groups.length === q.groups.length &&
    p.who === q.who &&
    p.notes.join("\n") === q.notes.join("\n") &&
    p.summary === q.summary
  );
}

export function fileOf(view: EditorView): string | undefined {
  return view.state.field(editorInfoField, false)?.file?.path;
}

/**
 * Obsidian при смене заметки во вкладке пересоздаёт состояние редактора (и
 * наше поле вместе с ним) или заменяет весь текст разом. И то и другое
 * замечаем здесь и просим данные заново — после текущего обновления.
 */
function requester(api: BannerApi): Extension {
  return ViewPlugin.fromClass(
    class {
      private path: string | undefined;
      constructor(readonly view: EditorView) {
        this.path = fileOf(view);
        this.ask();
      }
      update(u: ViewUpdate) {
        const path = fileOf(u.view);
        let whole = false;
        if (u.docChanged) {
          u.changes.iterChanges((fromA, toA) => {
            if (fromA === 0 && toA === u.startState.doc.length && toA > 0) whole = true;
          });
        }
        if (path !== this.path || whole) {
          this.path = path;
          this.ask();
        }
      }
      private ask() {
        window.setTimeout(() => api.request(this.view), 0);
      }
    },
  );
}

export function coauthorExtension(api: BannerApi): Extension {
  return [changesField, bannerPanel(api), requester(api)];
}
