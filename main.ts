import {
  App,
  Plugin,
  PluginSettingTab,
  Setting,
  WorkspaceLeaf,
  ItemView,
  MarkdownView,
  Editor,
  Notice,
} from "obsidian";

/* ────────────────────────── constants ────────────────────────── */

const VIEW_TYPE = "ollama-translator-view";

/* ────────────────────────── languages ────────────────────────── */

const LANGUAGES: { code: string; name: string }[] = [
  { code: "af", name: "Afrikaans" },
  { code: "ar", name: "Arabic" },
  { code: "az", name: "Azerbaijani" },
  { code: "be", name: "Belarusian" },
  { code: "bg", name: "Bulgarian" },
  { code: "bn", name: "Bengali" },
  { code: "bs", name: "Bosnian" },
  { code: "ca", name: "Catalan" },
  { code: "cs", name: "Czech" },
  { code: "cy", name: "Welsh" },
  { code: "da", name: "Danish" },
  { code: "de", name: "German" },
  { code: "el", name: "Greek" },
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "et", name: "Estonian" },
  { code: "fa", name: "Persian" },
  { code: "fi", name: "Finnish" },
  { code: "fr", name: "French" },
  { code: "ga", name: "Irish" },
  { code: "he", name: "Hebrew" },
  { code: "hi", name: "Hindi" },
  { code: "hr", name: "Croatian" },
  { code: "hu", name: "Hungarian" },
  { code: "hy", name: "Armenian" },
  { code: "id", name: "Indonesian" },
  { code: "is", name: "Icelandic" },
  { code: "it", name: "Italian" },
  { code: "ja", name: "Japanese" },
  { code: "ka", name: "Georgian" },
  { code: "kk", name: "Kazakh" },
  { code: "ko", name: "Korean" },
  { code: "lt", name: "Lithuanian" },
  { code: "lv", name: "Latvian" },
  { code: "mk", name: "Macedonian" },
  { code: "mn", name: "Mongolian" },
  { code: "ms", name: "Malay" },
  { code: "mt", name: "Maltese" },
  { code: "nl", name: "Dutch" },
  { code: "no", name: "Norwegian" },
  { code: "pl", name: "Polish" },
  { code: "pt", name: "Portuguese" },
  { code: "ro", name: "Romanian" },
  { code: "ru", name: "Russian" },
  { code: "sk", name: "Slovak" },
  { code: "sl", name: "Slovenian" },
  { code: "sq", name: "Albanian" },
  { code: "sr", name: "Serbian" },
  { code: "sv", name: "Swedish" },
  { code: "sw", name: "Swahili" },
  { code: "ta", name: "Tamil" },
  { code: "te", name: "Telugu" },
  { code: "tg", name: "Tajik" },
  { code: "th", name: "Thai" },
  { code: "tr", name: "Turkish" },
  { code: "uk", name: "Ukrainian" },
  { code: "ur", name: "Urdu" },
  { code: "uz", name: "Uzbek" },
  { code: "vi", name: "Vietnamese" },
  { code: "zh", name: "Chinese" },
];

function langName(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.name ?? code;
}

/* ────────────────────────── settings ─────────────────────────── */

interface TranslatorSettings {
  ollamaUrl: string;
  model: string;
  sourceLang: string;
  targetLang: string;
}

const DEFAULT_SETTINGS: TranslatorSettings = {
  ollamaUrl: "http://localhost:11434",
  model: "translategemma:4b",
  sourceLang: "en",
  targetLang: "ru",
};

/* ────────────────────────── prompt builder ───────────────────── */

function buildPrompt(
  srcName: string,
  srcCode: string,
  tgtName: string,
  tgtCode: string,
  text: string
): string {
  return (
    `You are a professional ${srcName} (${srcCode}) to ${tgtName} (${tgtCode}) translator. ` +
    `Your goal is to accurately convey the meaning and nuances of the original ${srcName} text ` +
    `while adhering to ${tgtName} grammar, vocabulary, and cultural sensitivities.\n` +
    `Produce only the ${tgtName} translation, without any additional explanations or commentary. ` +
    `Please translate the following ${srcName} text into ${tgtName}:\n\n\n` +
    text
  );
}

/* ═══════════════════════════════════════════════════════════════
   VIEW — side-panel translator
   ═══════════════════════════════════════════════════════════════ */

class TranslatorView extends ItemView {
  plugin: TranslatorPlugin;

  /* state */
  private autoMode = false;
  private lastSelection = "";
  private abortCtrl: AbortController | null = null;
  private pollTimer = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTranslation = "";

  /** Последний известный MarkdownView — не теряем при клике на панель */
  private lastEditorView: MarkdownView | null = null;

  /* DOM */
  srcSelect!: HTMLSelectElement;
  tgtSelect!: HTMLSelectElement;
  toggleBtn!: HTMLButtonElement;
  srcTextarea!: HTMLTextAreaElement;
  outBox!: HTMLDivElement;
  statusEl!: HTMLDivElement;

  constructor(leaf: WorkspaceLeaf, plugin: TranslatorPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE;
  }
  getDisplayText(): string {
    return "Translator";
  }
  getIcon(): string {
    return "languages";
  }

  /* ── find / track editor ─────────────────────────────────── */

  /**
   * Возвращает последний известный MarkdownView.
   * Сначала пробует текущий активный, потом сохранённый,
   * потом ищет любой открытый markdown-лист.
   */
  private findEditor(): MarkdownView | null {
    // 1. текущий активный
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active) {
      this.lastEditorView = active;
      return active;
    }

    // 2. сохранённый, если лист ещё жив
    if (this.lastEditorView) {
      const leaf = this.lastEditorView.leaf;
      // проверяем что лист ещё прикреплён
      if (leaf && (leaf as any).parent) {
        return this.lastEditorView;
      }
      this.lastEditorView = null;
    }

    // 3. ищем любой markdown-лист
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const l of leaves) {
      if (l.view instanceof MarkdownView) {
        this.lastEditorView = l.view;
        return this.lastEditorView;
      }
    }

    return null;
  }

  /* ── build UI ────────────────────────────────────────────── */

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement;
    root.empty();
    root.addClass("tr-root");

    // слушаем смену активного листа, запоминаем редактор
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf && leaf.view instanceof MarkdownView) {
          this.lastEditorView = leaf.view;
        }
      })
    );

    // попробуем сразу найти редактор
    this.findEditor();

    // ---- language selectors ----
    const langRow = root.createDiv("tr-lang-row");
    this.srcSelect = this.makeSelect(
      langRow,
      this.plugin.settings.sourceLang
    );
    const swapBtn = langRow.createEl("button", {
      cls: "tr-swap",
      attr: { "aria-label": "Swap languages" },
    });
    swapBtn.setText("⇄");
    swapBtn.addEventListener("click", () => this.swapLangs());
    this.tgtSelect = this.makeSelect(
      langRow,
      this.plugin.settings.targetLang
    );

    // ---- control buttons ----
    const controls = root.createDiv("tr-controls");

    this.toggleBtn = controls.createEl("button", { cls: "tr-toggle" });
    this.renderToggle();
    this.toggleBtn.addEventListener("click", () => {
      this.autoMode = !this.autoMode;
      this.renderToggle();
      if (this.autoMode) {
        this.lastSelection = "";
        this.checkSelection();
      }
    });

    const manualBtn = controls.createEl("button", {
      cls: "tr-btn",
      text: "▶ Translate",
    });
    manualBtn.addEventListener("click", () => this.translateManual());

    // ---- source textarea (editable) ----
    root.createEl("label", { cls: "tr-label", text: "Source" });
    this.srcTextarea = root.createEl("textarea", {
      cls: "tr-textarea",
      attr: { placeholder: "Select text in editor or type here…", rows: "3" },
    });
    this.srcTextarea.addEventListener("input", () => this.autoResize());

    // ---- result header + box ----
    const resHead = root.createDiv("tr-result-header");
    resHead.createEl("label", { cls: "tr-label", text: "Translation" });

    const btns = resHead.createDiv("tr-result-btns");

    const copyBtn = btns.createEl("button", {
      cls: "tr-icon-btn",
      attr: { "aria-label": "Copy translation" },
    });
    copyBtn.setText("📋");
    copyBtn.addEventListener("click", () => this.copyResult());

    const replaceBtn = btns.createEl("button", {
      cls: "tr-icon-btn",
      attr: { "aria-label": "Replace selection with translation" },
    });
    replaceBtn.setText("↩");
    replaceBtn.addEventListener("click", () => this.replaceSelection());

    const insertBtn = btns.createEl("button", {
      cls: "tr-icon-btn",
      attr: { "aria-label": "Insert at cursor" },
    });
    insertBtn.setText("⤵");
    insertBtn.addEventListener("click", () => this.insertAtCursor());

    this.outBox = root.createDiv("tr-box tr-out");
    this.statusEl = root.createDiv("tr-status");

    // ---- start polling ----
    this.pollTimer = window.setInterval(() => this.checkSelection(), 350);
    this.register(() => window.clearInterval(this.pollTimer));
  }

  async onClose(): Promise<void> {
    this.abortCtrl?.abort();
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
  }

  /* ── helpers ─────────────────────────────────────────────── */

  private makeSelect(
    parent: HTMLElement,
    defaultVal: string
  ): HTMLSelectElement {
    const sel = parent.createEl("select", { cls: "tr-select" });
    for (const l of LANGUAGES) {
      const opt = sel.createEl("option", {
        text: l.name,
        value: l.code,
      });
      if (l.code === defaultVal) opt.selected = true;
    }
    return sel;
  }

  private renderToggle(): void {
    this.toggleBtn.setText(this.autoMode ? "🟢 Auto" : "⚪ Auto");
    this.toggleBtn.toggleClass("is-active", this.autoMode);
  }

  private swapLangs(): void {
    const tmp = this.srcSelect.value;
    this.srcSelect.value = this.tgtSelect.value;
    this.tgtSelect.value = tmp;
    const text = this.srcTextarea.value.trim();
    if (text) this.scheduleTranslation(text);
  }

  private autoResize(): void {
    const ta = this.srcTextarea;
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight + "px";
  }

  /* ── selection polling ───────────────────────────────────── */

  private checkSelection(): void {
    if (!this.autoMode) return;
    const view = this.findEditor();
    if (!view) return;
    const sel = view.editor.getSelection();
    if (sel && sel.trim() && sel !== this.lastSelection) {
      this.lastSelection = sel;
      this.srcTextarea.value = sel;
      this.autoResize();
      this.scheduleTranslation(sel);
    }
  }

  private scheduleTranslation(text: string): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.doTranslate(text), 400);
  }

  /* ── manual translate ────────────────────────────────────── */

  private translateManual(): void {
    // Берём текст из textarea — НЕ из редактора
    const text = this.srcTextarea.value.trim();

    if (!text) {
      // если textarea пуста — попробуем взять выделение из редактора
      const view = this.findEditor();
      if (view) {
        const sel = view.editor.getSelection();
        if (sel?.trim()) {
          this.srcTextarea.value = sel;
          this.autoResize();
          this.doTranslate(sel);
          return;
        }
      }
      new Notice("Enter text or select something in the editor");
      return;
    }

    this.doTranslate(text);
  }

  /* ── core translation (streaming) ────────────────────────── */

  async doTranslate(text: string): Promise<void> {
    this.abortCtrl?.abort();
    this.abortCtrl = new AbortController();
    const signal = this.abortCtrl.signal;

    const sc = this.srcSelect.value;
    const tc = this.tgtSelect.value;
    const prompt = buildPrompt(langName(sc), sc, langName(tc), tc, text);

    this.outBox.setText("");
    this.lastTranslation = "";
    this.statusEl.setText("⏳ Translating…");
    this.statusEl.className = "tr-status loading";

    try {
      const res = await fetch(
        `${this.plugin.settings.ollamaUrl}/api/chat`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: this.plugin.settings.model,
            messages: [{ role: "user", content: prompt }],
            stream: true,
          }),
          signal,
        }
      );

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      }

      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let result = "";

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop()!;

          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const obj = JSON.parse(line);
              if (obj.message?.content) {
                result += obj.message.content;
                this.outBox.setText(result);
                this.outBox.scrollTop = this.outBox.scrollHeight;
              }
            } catch {
              /* skip */
            }
          }
        }
        this.lastTranslation = result;
      } else {
        const raw = await res.text();
        let result = "";
        for (const line of raw.split("\n")) {
          if (!line.trim()) continue;
          try {
            const obj = JSON.parse(line);
            if (obj.message?.content) result += obj.message.content;
          } catch {
            /* skip */
          }
        }
        this.outBox.setText(result);
        this.lastTranslation = result;
      }

      this.statusEl.setText("✅ Done");
      this.statusEl.className = "tr-status done";
    } catch (err: any) {
      if (err.name === "AbortError") return;
      this.statusEl.setText("❌ " + err.message);
      this.statusEl.className = "tr-status error";
      console.error("[Translator]", err);
    }
  }

  /* ── result actions ──────────────────────────────────────── */

  private copyResult(): void {
    const text = this.lastTranslation;
    if (!text) {
      new Notice("Nothing to copy");
      return;
    }
    navigator.clipboard.writeText(text);
    new Notice("Translation copied");
  }

  private replaceSelection(): void {
    const text = this.lastTranslation;
    if (!text) {
      new Notice("Nothing to insert");
      return;
    }
    const view = this.findEditor();
    if (!view) {
      new Notice("No editor found — open a note first");
      return;
    }
    const sel = view.editor.getSelection();
    if (!sel) {
      new Notice("Nothing is selected in the editor");
      return;
    }
    view.editor.replaceSelection(text);
    new Notice("Selection replaced");
  }

  private insertAtCursor(): void {
    const text = this.lastTranslation;
    if (!text) {
      new Notice("Nothing to insert");
      return;
    }
    const view = this.findEditor();
    if (!view) {
      new Notice("No editor found — open a note first");
      return;
    }
    const cursor = view.editor.getCursor();
    view.editor.replaceRange(text, cursor);
    new Notice("Translation inserted");
  }
}

/* ═══════════════════════════════════════════════════════════════
   PLUGIN
   ═══════════════════════════════════════════════════════════════ */

export default class TranslatorPlugin extends Plugin {
  settings!: TranslatorSettings;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(VIEW_TYPE, (leaf) => new TranslatorView(leaf, this));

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

/* ═══════════════════════════════════════════════════════════════
   SETTINGS TAB
   ═══════════════════════════════════════════════════════════════ */

class TranslatorSettingTab extends PluginSettingTab {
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