// ---------------------------------------------------------------------------
// Настройки и окно настроек. Цветов здесь нет намеренно: подсветка берёт
// синий и оранжевый из темы (--color-blue-rgb, --color-orange-rgb), а свои
// задаются сниппетом через --cc-ins-rgb и --cc-del-rgb.
// ---------------------------------------------------------------------------

import { App, PluginSettingTab, Setting } from "obsidian";
import type CoauthorChanges from "./main";
import { LangPref, S } from "./strings";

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
  language: LangPref;
  /** Путь к git; пусто — искать самим. */
  gitPath: string;
}

export const DEFAULT_SETTINGS: Settings = {
  aliases: "",
  disabledRepos: [],
  deletedMode: "collapse",
  summaryThreshold: 30,
  notify: true,
  language: "auto",
  gitPath: "",
};

export class SettingsTab extends PluginSettingTab {
  constructor(app: App, private plugin: CoauthorChanges) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const T = S.set;

    const ids = this.plugin.identities();
    new Setting(containerEl).setName(T.who).setDesc(T.whoDesc(ids.length ? ids.map((i) => `${i.name} <${i.email}>`).join(", ") : T.notRead));
    new Setting(containerEl)
      .setName(T.aliases)
      .setDesc(T.aliasesDesc)
      .addTextArea((t) =>
        t
          .setPlaceholder("Name\nname@work.example")
          .setValue(this.plugin.settings.aliases)
          .onChange(async (v) => {
            this.plugin.settings.aliases = v;
            await this.plugin.saveSettings(true);
          }),
      );

    new Setting(containerEl).setName(T.where).setHeading();
    const repos = this.plugin.repoList();
    if (!repos.length) containerEl.createEl("p", { cls: "setting-item-description", text: T.noRepos });
    for (const repo of repos) {
      new Setting(containerEl)
        .setName(repo.rel || S.rootRepo)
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

    new Setting(containerEl).setName(T.show).setHeading();
    new Setting(containerEl)
      .setName(T.language)
      .setDesc(T.languageDesc)
      .addDropdown((d) =>
        d
          .addOptions(T.languageOpts)
          .setValue(this.plugin.settings.language)
          .onChange(async (v) => {
            this.plugin.settings.language = v as LangPref;
            await this.plugin.applyLanguage();
            this.display();
          }),
      );
    new Setting(containerEl)
      .setName(T.deleted)
      .setDesc(T.deletedDesc)
      .addDropdown((d) =>
        d
          .addOptions(T.deletedOpts)
          .setValue(this.plugin.settings.deletedMode)
          .onChange(async (v) => {
            this.plugin.settings.deletedMode = v as DeletedMode;
            await this.plugin.saveSettings(true);
          }),
      );
    new Setting(containerEl)
      .setName(T.summary)
      .setDesc(T.summaryDesc)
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
      .setName(T.notify)
      .setDesc(T.notifyDesc)
      .addToggle((t) =>
        t.setValue(this.plugin.settings.notify).onChange(async (on) => {
          this.plugin.settings.notify = on;
          await this.plugin.saveSettings(false);
        }),
      );

    new Setting(containerEl).setName("Git").setHeading();
    new Setting(containerEl)
      .setName(T.gitPath)
      .setDesc(T.gitPathDesc)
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
