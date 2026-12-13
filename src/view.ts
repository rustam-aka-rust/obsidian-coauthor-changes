// ---------------------------------------------------------------------------
// Лента справа: заметки с непросмотренными чужими правками и недавно
// просмотренные. Только читает то, что посчитал плагин.
// ---------------------------------------------------------------------------

import { ItemView, setIcon, WorkspaceLeaf } from "obsidian";
import type CoauthorChanges from "./main";
import { changes, notes, plural, S, when } from "./strings";

/** С какого числа заметок в одной папке лента собирает их в группу (дамп). */
const GROUP_MIN = 3;

export const VIEW_TYPE = "coauthor-changes-view";

export interface FeedItem {
  /** Путь в хранилище. */
  path: string;
  title: string;
  /** Папка заметки в хранилище и её короткая подпись. */
  folder: string;
  folderLabel: string;
  kind: "new" | "edited" | "deleted";
  /** Подпись справа: число правок или метка. */
  badge: string;
  meta: string;
  deleted: boolean;
  isOpen: boolean;
}

export interface SeenItem {
  path: string;
  title: string;
  meta: string;
}

export class ChangesView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private plugin: CoauthorChanges) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return S.viewTitle;
  }

  getIcon(): string {
    return "git-compare";
  }

  /** Свёрнутые и развёрнутые руками группы (папка → открыта ли). */
  private expandedGroups = new Map<string, boolean>();

  async onOpen(): Promise<void> {
    this.render();
  }

  render(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("cc-feed");
    const { unseen, seen } = this.plugin.feed();

    root.createDiv({ cls: "cc-feed-title", text: S.viewTitle });
    if (!unseen.length && !seen.length) {
      root.createDiv({ cls: "cc-feed-empty", text: S.empty });
      return;
    }

    root.createDiv({ cls: "cc-feed-section", text: unseen.length ? `${S.unseen} · ${notes(unseen.length)}` : S.unseen });
    if (!unseen.length) root.createDiv({ cls: "cc-feed-empty", text: S.empty });

    // Папки в порядке самой свежей правки; одиночки остаются карточками.
    const byFolder = new Map<string, FeedItem[]>();
    for (const item of unseen) {
      const list = byFolder.get(item.folder) ?? [];
      list.push(item);
      byFolder.set(item.folder, list);
    }
    const loose = unseen.filter((i) => (byFolder.get(i.folder)?.length ?? 0) < GROUP_MIN);
    const twins = new Set(loose.map((i) => i.title).filter((t, i, all) => all.indexOf(t) !== i));
    for (const [folder, items] of byFolder) {
      if (items.length >= GROUP_MIN) this.group(root, folder, items);
      else for (const item of items) this.card(root, item, twins.has(item.title));
    }

    if (unseen.length) {
      root.createEl("button", { cls: "cc-feed-all", text: S.markAllSeen }).addEventListener("click", () => void this.plugin.markAllSeen());
    }

    if (seen.length) {
      root.createDiv({ cls: "cc-feed-section", text: S.seen });
      for (const item of seen) {
        const card = root.createEl("button", { cls: "cc-feed-item is-seen" });
        card.createDiv({ cls: "cc-feed-item-title", text: item.title });
        card.createDiv({ cls: "cc-feed-item-meta", text: item.meta });
        card.addEventListener("click", () => void this.plugin.openNote(item.path));
      }
    }
  }

  private card(parent: HTMLElement, item: FeedItem, showFolder: boolean) {
    const card = parent.createEl("button", { cls: `cc-feed-item${item.isOpen ? " is-active" : ""}${item.deleted ? " is-deleted" : ""}` });
    const top = card.createDiv("cc-feed-item-top");
    top.createSpan({ cls: "cc-feed-item-title", text: item.title });
    top.createSpan({ cls: "cc-feed-badge", text: item.badge });
    if (showFolder) card.createDiv({ cls: "cc-feed-item-folder", text: item.folderLabel, attr: { title: item.folder } });
    card.createDiv({ cls: "cc-feed-item-meta", text: item.meta });
    if (item.deleted) card.setAttr("disabled", "true");
    else card.addEventListener("click", () => void this.plugin.openNote(item.path));
  }

  /** Папка из дампа: шапка со счётом, сворачивается; «Просмотрено» — на всю папку. */
  private group(parent: HTMLElement, folder: string, items: FeedItem[]) {
    const edited = items.filter((i) => i.kind === "edited").length;
    const fresh = items.filter((i) => i.kind === "new").length;
    const gone = items.filter((i) => i.kind === "deleted").length;
    // Сами по себе открыты группы с правками: правка в дампе не должна прятаться.
    const open = this.expandedGroups.get(folder) ?? edited > 0;
    const summary = [
      edited ? `${edited} с правками` : "",
      fresh ? `${fresh} ${plural(fresh, "новая", "новых", "новых")}` : "",
      gone ? `${gone} ${plural(gone, "удалена", "удалены", "удалено")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    const box = parent.createDiv(`cc-feed-group${open ? " is-open" : ""}`);
    const head = box.createDiv("cc-feed-group-head");
    const toggle = head.createEl("button", {
      cls: "cc-feed-group-toggle",
      attr: { "aria-expanded": String(open), title: folder },
    });
    setIcon(toggle.createSpan("cc-feed-group-chevron"), open ? "chevron-down" : "chevron-right");
    const label = toggle.createSpan("cc-feed-group-label");
    label.createSpan({ cls: "cc-feed-group-name", text: items[0].folderLabel });
    label.createSpan({ cls: "cc-feed-group-count", text: summary });
    toggle.addEventListener("click", () => {
      this.expandedGroups.set(folder, !open);
      this.render();
    });
    head
      .createEl("button", {
        cls: "cc-feed-group-seen",
        text: S.markSeen,
        attr: { "aria-label": `Отметить просмотренной всю папку «${items[0].folderLabel}»` },
      })
      .addEventListener("click", () => void this.plugin.markSeenMany(items.map((i) => i.path)));

    if (!open) return;
    const list = box.createDiv("cc-feed-group-list");
    for (const item of items) this.card(list, item, false);
  }
}

export function feedMeta(who: string, times: number[], isOpen: boolean): string {
  const shown = [...new Set(times.map((t) => when(t)))].slice(-2);
  return [who, shown.join(" и "), isOpen ? S.open : ""].filter(Boolean).join(" · ");
}

export function seenMeta(count: number, at: number): string {
  // У новой заметки правок ноль — «0 правок» читалось бы странно.
  return count ? `${changes(count)} · просмотрено ${when(at)}` : `просмотрено ${when(at)}`;
}
