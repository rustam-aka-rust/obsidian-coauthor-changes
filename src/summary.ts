// ---------------------------------------------------------------------------
// Сводка «было / стало»: когда правок так много, что подсветка мешает читать.
// Клик по строке закрывает окно и ведёт к правке.
// ---------------------------------------------------------------------------

import { App, Modal } from "obsidian";
import { EditorView } from "@codemirror/view";
import { changesField, navigate, setCurrent } from "./editor";
import { KIND, S } from "./strings";

function clip(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 300 ? `${t.slice(0, 297)}…` : t;
}

export class SummaryModal extends Modal {
  constructor(app: App, private view: EditorView) {
    super(app);
  }

  onOpen(): void {
    const p = this.view.state.field(changesField, false)?.payload;
    this.titleEl.setText(S.summaryTitle);
    this.modalEl.addClass("cc-summary-modal");
    if (!p) return;
    const table = this.contentEl.createEl("table", { cls: "cc-summary" });
    const head = table.createEl("thead").createEl("tr");
    head.createEl("th", { text: "№" });
    head.createEl("th", { text: S.summaryWas });
    head.createEl("th", { text: S.summaryNow });
    const body = table.createEl("tbody");
    p.groups.forEach((g, i) => {
      const tr = body.createEl("tr", { attr: { tabindex: "0" } });
      tr.createEl("td", { text: `${i + 1}`, attr: { title: KIND[g.kind] } });
      tr.createEl("td", { cls: "cc-summary-was", text: clip(g.deleted) || "—" });
      tr.createEl("td", { cls: "cc-summary-now", text: clip(g.inserted) || "—" });
      const go = () => {
        this.close();
        this.view.dispatch({ effects: setCurrent.of((i - 1 + p.groups.length) % p.groups.length) });
        navigate(this.view, 1);
      };
      tr.addEventListener("click", go);
      tr.addEventListener("keydown", (e) => {
        if (e.key === "Enter") go();
      });
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
