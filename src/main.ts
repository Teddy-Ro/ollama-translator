import { Plugin, Notice } from "obsidian";
import { VIEW_TYPE } from "./constants";
import {
  TranslatorSettings,
  DEFAULT_SETTINGS,
  TranslatorSettingTab,
} from "./settings";
import { TranslatorView } from "./view";

export default class TranslatorPlugin extends Plugin {
  settings!: TranslatorSettings;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(
      VIEW_TYPE,
      (leaf) => new TranslatorView(leaf, this)
    );

    this.addRibbonIcon("languages", "Open Translator", () =>
      this.activateView()
    );

    this.addCommand({
      id: "open-translator",
      name: "Open Translator panel",
      callback: () => this.activateView(),
    });

    this.addCommand({
      id: "translate-selection",
      name: "Translate current selection",
      editorCallback: (editor) => {
        const sel = editor.getSelection();
        if (!sel?.trim()) {
          new Notice("Nothing selected");
          return;
        }
        this.activateView().then(() => {
          const leaf =
            this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
          if (leaf) {
            const view = leaf.view as TranslatorView;
            view.srcTextarea.value = sel;
            view.doTranslate(sel);
          }
        });
      },
    });

    this.addSettingTab(new TranslatorSettingTab(this.app, this));
  }

  onunload(): void {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign(
      {},
      DEFAULT_SETTINGS,
      await this.loadData()
    );
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];

    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (rightLeaf) {
        await rightLeaf.setViewState({
          type: VIEW_TYPE,
          active: true,
        });
        leaf = rightLeaf;
      }
    }
    if (leaf) workspace.revealLeaf(leaf);
  }
}