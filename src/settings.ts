// ---------------------------------------------------------------------------
// Настройки и окно настроек. Цветов здесь нет намеренно: подсветка берёт
// синий и оранжевый из темы (--color-blue-rgb, --color-orange-rgb), а свои
// задаются сниппетом через --cc-ins-rgb и --cc-del-rgb.
// ---------------------------------------------------------------------------

import { App, PluginSettingTab, Setting } from "obsidian";
import type CoauthorChanges from "./main";

export type DeletedMode = "collapse" | "strike" | "hide";

export interface Settings {
  /** Дополнительные имена и адреса, которые тоже «я», по одному в строке. */
  aliases: string;
  /** Папки с git (путь от корня хранилища, "" — корень), где не смотреть. */
  disabledRepos: string[];
  deletedMode: DeletedMode;
  /** Больше стольких правок — плашка предлагает сводку. */
  summaryThreshold: number;
  notify: boolean;
  /** Путь к git; пусто — искать самим. */
  gitPath: string;
}

export const DEFAULT_SETTINGS: Settings = {
  aliases: "",
  disabledRepos: [],
  deletedMode: "collapse",
  summaryThreshold: 30,
  notify: true,
  gitPath: "",
};

export class SettingsTab extends PluginSettingTab {
  constructor(app: App, private plugin: CoauthorChanges) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const ids = this.plugin.identities();
    new Setting(containerEl)
      .setName("Кто я")
      .setDesc(
        `Свои коммиты не подсвечиваются. Имя и адрес берутся из git на этом компьютере: ${
          ids.length ? ids.map((i) => `${i.name} <${i.email}>`).join(", ") : "пока не прочитаны"
        }.`,
      );
    new Setting(containerEl)
      .setName("Это тоже я")
      .setDesc("Если коммитишь с другого компьютера под другим именем или адресом — по одному в строке.")
      .addTextArea((t) =>
        t
          .setPlaceholder("Rustam\nrustam@work.example")
          .setValue(this.plugin.settings.aliases)
          .onChange(async (v) => {
            this.plugin.settings.aliases = v;
            await this.plugin.saveSettings(true);
          }),
      );

    new Setting(containerEl).setName("Где смотреть").setHeading();
    const repos = this.plugin.repoList();
    if (!repos.length) {
      containerEl.createEl("p", { cls: "setting-item-description", text: "Папок с git в хранилище не нашлось." });
    }
    for (const repo of repos) {
      new Setting(containerEl)
        .setName(repo.rel || "Корень хранилища")
        .setDesc(repo.desc)
        .addToggle((t) =>
          t.setValue(!this.plugin.settings.disabledRepos.includes(repo.rel)).onChange(async (on) => {
            const list = this.plugin.settings.disabledRepos.filter((r) => r !== repo.rel);
            if (!on) list.push(repo.rel);
            this.plugin.settings.disabledRepos = list;
            await this.plugin.saveSettings(true);
          }),
        );
    }

    new Setting(containerEl).setName("Как показывать").setHeading();
    new Setting(containerEl)
      .setName("Удалённый текст")
      .setDesc("Удалённые абзацы можно свернуть в плашку, показывать зачёркнутыми или скрыть совсем.")
      .addDropdown((d) =>
        d
          .addOptions({ collapse: "Свернуть плашкой", strike: "Зачёркнутым", hide: "Скрыть" })
          .setValue(this.plugin.settings.deletedMode)
          .onChange(async (v) => {
            this.plugin.settings.deletedMode = v as DeletedMode;
            await this.plugin.saveSettings(true);
          }),
      );
    new Setting(containerEl)
      .setName("Сводка вместо подсветки")
      .setDesc("Если правок в заметке больше этого числа, плашка предложит таблицу «было / стало».")
      .addText((t) =>
        t.setValue(String(this.plugin.settings.summaryThreshold)).onChange(async (v) => {
          const n = Number(v);
          if (Number.isFinite(n) && n > 0) {
            this.plugin.settings.summaryThreshold = Math.round(n);
            await this.plugin.saveSettings(false);
          }
        }),
      );
    new Setting(containerEl)
      .setName("Уведомление о новых правках")
      .setDesc("Всплывает, когда в git пришли чужие коммиты.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.notify).onChange(async (on) => {
          this.plugin.settings.notify = on;
          await this.plugin.saveSettings(false);
        }),
      );

    new Setting(containerEl).setName("Git").setHeading();
    new Setting(containerEl)
      .setName("Путь к git")
      .setDesc("Пусто — найти самим. Нужен, только если git стоит в необычном месте.")
      .addText((t) =>
        t
          .setPlaceholder("/usr/bin/git")
          .setValue(this.plugin.settings.gitPath)
          .onChange(async (v) => {
            this.plugin.settings.gitPath = v.trim();
            await this.plugin.saveSettings(true);
          }),
      );
  }
}
