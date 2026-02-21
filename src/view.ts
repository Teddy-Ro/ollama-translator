import {
  ItemView,
  MarkdownView,
  Notice,
  WorkspaceLeaf,
  setIcon,
} from "obsidian";
import { VIEW_TYPE } from "./constants";
import { LANGUAGES, langName } from "./languages";
import { buildPrompt } from "./prompt";
import type TranslatorPlugin from "./main";

export class TranslatorView extends ItemView {
  plugin: TranslatorPlugin;

  /* state */
  private autoMode = false;
  private lastSelection = "";
  private abortCtrl: AbortController | null = null;
  private pollTimer = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTranslation = "";

  /** Последний известный MarkdownView */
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

  private setStatus(icon: string | null, text: string, cls: string): void {
    this.statusEl.empty();
    this.statusEl.className = `tr-status ${cls}`;

    if (icon) {
        const iconSpan = this.statusEl.createSpan("tr-status-icon");
        setIcon(iconSpan, icon);
        this.statusEl.appendText(` ${text}`);
    } else {
        this.statusEl.appendText(text);
    }
  }


  private findEditor(): MarkdownView | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active) {
      this.lastEditorView = active;
      return active;
    }

    if (this.lastEditorView) {
      const leaf = this.lastEditorView.leaf;
      if (leaf && (leaf as any).parent) {
        return this.lastEditorView;
      }
      this.lastEditorView = null;
    }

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

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf && leaf.view instanceof MarkdownView) {
          this.lastEditorView = leaf.view;
        }
      })
    );

    this.findEditor();

    // ---- language selectors ----
    const langRow = root.createDiv("tr-lang-row");
    this.srcSelect = this.makeSelect(langRow, this.plugin.settings.sourceLang);

    const swapBtn = langRow.createEl("button", {
      cls: "tr-swap",
      attr: { "aria-label": "Swap languages" },
    });
    setIcon(swapBtn, "arrow-left-right");
    swapBtn.addEventListener("click", () => this.swapLangs());

    this.tgtSelect = this.makeSelect(langRow, this.plugin.settings.targetLang);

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
      text: "Translate",
    });
    manualBtn.addEventListener("click", () => this.translateManual());

    // ---- source textarea ----
    root.createEl("label", { cls: "tr-label", text: "Source" });
    this.srcTextarea = root.createEl("textarea", {
      cls: "tr-textarea",
      attr: {
        placeholder: "Select text in editor or type here…",
        rows: "3",
      },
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
    setIcon(copyBtn, "clipboard");
    copyBtn.addEventListener("click", () => this.copyResult());

    const replaceBtn = btns.createEl("button", {
      cls: "tr-icon-btn",
      attr: { "aria-label": "Replace selection" },
    });
    setIcon(replaceBtn, "replace");
    replaceBtn.addEventListener("click", () => this.replaceSelection());

    const insertBtn = btns.createEl("button", {
      cls: "tr-icon-btn",
      attr: { "aria-label": "Insert at cursor" },
    });
    setIcon(insertBtn, "text-cursor");
    insertBtn.addEventListener("click", () => this.insertAtCursor());

    this.outBox = root.createDiv("tr-box tr-out");
    this.statusEl = root.createDiv("tr-status");

    // ---- polling ----
    this.pollTimer = window.setInterval(() => this.checkSelection(), 350);
    this.register(() => window.clearInterval(this.pollTimer));
  }

  async onClose(): Promise<void> {
    this.abortCtrl?.abort();
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
  }

  /* ── helpers ─────────────────────────────────────────────── */

  private makeSelect(parent: HTMLElement, defaultVal: string): HTMLSelectElement {
    const sel = parent.createEl("select", { cls: "tr-select" });
    for (const l of LANGUAGES) {
      const opt = sel.createEl("option", { text: l.name, value: l.code });
      if (l.code === defaultVal) opt.selected = true;
    }
    return sel;
  }

  private renderToggle(): void {
    this.toggleBtn.setText(this.autoMode ? "Auto" : "Auto");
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
    const text = this.srcTextarea.value.trim();

    if (!text) {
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
    this.setStatus(null, "Translating…", "loading");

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

      this.setStatus(null, "Done", "done");
    } catch (err: any) {
      if (err.name === "AbortError") return;
      this.setStatus(null, err.message, "error");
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