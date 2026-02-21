import { App, PluginSettingTab, Setting } from "obsidian";
import { LANGUAGES } from "./languages";
import type TranslatorPlugin from "./main";

export interface TranslatorSettings {
  ollamaUrl: string;
  model: string;
  sourceLang: string;
  targetLang: string;
}

export const DEFAULT_SETTINGS: TranslatorSettings = {
  ollamaUrl: "http://localhost:11434",
  model: "translategemma:4b",
  sourceLang: "en",
  targetLang: "ru",
};

export class TranslatorSettingTab extends PluginSettingTab {
  plugin: TranslatorPlugin;

  constructor(app: App, plugin: TranslatorPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Ollama Translator — Settings" });

    new Setting(containerEl)
      .setName("Ollama URL")
      .setDesc("Address of the Ollama server (e.g. http://localhost:11434)")
      .addText((t) =>
        t
          .setPlaceholder("http://localhost:11434")
          .setValue(this.plugin.settings.ollamaUrl)
          .onChange(async (v) => {
            this.plugin.settings.ollamaUrl = v.replace(/\/+$/, "");
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Model")
      .setDesc("Ollama model name for translation")
      .addText((t) =>
        t
          .setPlaceholder("translategemma:4b")
          .setValue(this.plugin.settings.model)
          .onChange(async (v) => {
            this.plugin.settings.model = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default source language")
      .addDropdown((d) => {
        for (const l of LANGUAGES) d.addOption(l.code, l.name);
        d.setValue(this.plugin.settings.sourceLang);
        d.onChange(async (v) => {
          this.plugin.settings.sourceLang = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Default target language")
      .addDropdown((d) => {
        for (const l of LANGUAGES) d.addOption(l.code, l.name);
        d.setValue(this.plugin.settings.targetLang);
        d.onChange(async (v) => {
          this.plugin.settings.targetLang = v;
          await this.plugin.saveSettings();
        });
      });
  }
}