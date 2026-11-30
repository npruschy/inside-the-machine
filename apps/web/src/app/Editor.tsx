// The C editor: CodeMirror 6 mounted in a shadow root. CodeMirror then installs its styles as constructable
// stylesheets when the browser supports them. The shadow root keeps the editor theme isolated from the app.
import { autocompletion, closeBrackets, closeBracketsKeymap, completeAnyWord, completeFromList, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { cpp, cppLanguage } from "@codemirror/lang-cpp";
import { lintKeymap, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { HighlightStyle, bracketMatching, defaultHighlightStyle, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { Annotation, EditorState, Prec, RangeSet, StateEffect, StateField, type Extension } from "@codemirror/state";
import { tags as t } from "@lezer/highlight";
import { oneDark } from "@codemirror/theme-one-dark";
import { Decoration, EditorView, GutterMarker, ViewPlugin, crosshairCursor, drawSelection, dropCursor, gutter, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { useApp } from "./store";
import type { Controller } from "./controller";
import { markerLine } from "./marker";

const C_WORDS = [
  "auto", "break", "case", "char", "const", "continue", "default", "do", "double", "else", "enum", "extern", "float",
  "for", "goto", "if", "inline", "int", "long", "register", "restrict", "return", "short", "signed", "sizeof", "static",
  "struct", "switch", "typedef", "union", "unsigned", "void", "volatile", "while", "_Bool", "bool", "true", "false", "NULL",
  "#include", "#define", "<stdio.h>", "<stdlib.h>", "<string.h>", "<ctype.h>", "<math.h>", "<stdint.h>", "<stdbool.h>",
];
const LIBC = [
  "printf", "scanf", "puts", "putchar", "getchar", "fgets", "sprintf", "snprintf", "sscanf", "malloc", "calloc", "realloc",
  "free", "exit", "abs", "atoi", "strtol", "qsort", "rand", "srand", "strlen", "strcpy", "strncpy", "strcmp", "strncmp",
  "strcat", "strchr", "strstr", "memcpy", "memmove", "memset", "memcmp", "isalpha", "isdigit", "isspace", "toupper",
  "tolower", "sqrt", "pow", "fabs", "floor", "ceil",
];

/** Marks a change that comes from the store (an example was loaded), not from the user's typing. */
const external = Annotation.define<boolean>();
const execLine = StateEffect.define<number | null>();
const linkedLine = StateEffect.define<number | null>();
const breakpointsEffect = StateEffect.define<number[]>();
/** UTF-16 range of the source fragment explored in the compiler view. */
const nodeRange = StateEffect.define<{ from: number; to: number } | null>();

const nodeMark = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(nodeRange)) continue;
      const r = e.value;
      deco = r && r.to > r.from && r.to <= tr.state.doc.length ? Decoration.set([Decoration.mark({ class: "cm-linked-node" }).range(r.from, r.to)]) : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function lineDecoration(cls: string, effect: typeof execLine): Extension {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      deco = deco.map(tr.changes);
      for (const e of tr.effects) {
        if (!e.is(effect)) continue;
        const n = e.value;
        deco = n !== null && n >= 1 && n <= tr.state.doc.lines
          ? Decoration.set([Decoration.line({ class: cls }).range(tr.state.doc.line(n).from)])
          : Decoration.none;
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

class BreakpointMarker extends GutterMarker {
  constructor(private readonly cls: string) { super(); }
  override toDOM(): Node {
    const el = document.createElement("span");
    el.className = this.cls;
    el.textContent = "●";
    return el;
  }
}
const BP = new BreakpointMarker("cm-bp");
/** Sizes the gutter; never shown (CodeMirror hides the spacer). */
const SPACER = new BreakpointMarker("cm-bp-spacer");

const breakpointField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(breakpointsEffect)) {
        const doc = tr.state.doc;
        set = RangeSet.of(e.value.filter((l) => l <= doc.lines).map((l) => BP.range(doc.line(l).from)), true);
      }
    }
    return set;
  },
});

function breakpointGutter(onToggle: (line: number) => void): Extension {
  return [
    breakpointField,
    gutter({
      class: "cm-bp-gutter",
      markers: (v) => v.state.field(breakpointField),
      initialSpacer: () => SPACER,
      domEventHandlers: {
        mousedown(view, block) {
          onToggle(view.state.doc.lineAt(block.from).number);
          return true;
        },
      },
    }),
  ];
}

/** The one-dark red (#e06c75) has 4.4:1 on its background; this brighter one has 5.6:1 (WCAG AA needs 4.5:1). */
const accessibleSyntax = Prec.highest(syntaxHighlighting(HighlightStyle.define([
  { tag: [t.name, t.deleted, t.character, t.propertyName, t.macroName], color: "#ffa8b0" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment, t.meta], color: "#b6c0ce" },
  { tag: [t.operator, t.punctuation], color: "#c9d3e0" },
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.operatorKeyword, t.moduleKeyword], color: "#dfadf2" },
])));

/**
 * A wrapped line continues under its own code, not under the line number (VS Code's "same" wrapping indent).
 * Each line gets a class for its indentation; the theme gives every class the matching hanging padding. Classes, not
 * a style attribute: the strict CSP does not allow inline styles.
 */
const MAX_INDENT = 40;
const hangingIndent = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = this.build(view); }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
  build(view: EditorView): DecorationSet {
    const marks = [];
    for (const { from, to } of view.visibleRanges) {
      for (let pos = from; pos <= to;) {
        const line = view.state.doc.lineAt(pos);
        const lead = /^[ \t]*/.exec(line.text)![0];
        const cols = Math.min(MAX_INDENT, [...lead].reduce((n, c) => n + (c === "\t" ? 4 : 1), 0));
        if (cols > 0) marks.push(Decoration.line({ class: `cm-ind-${cols}` }).range(line.from));
        pos = line.to + 1;
      }
    }
    return Decoration.set(marks, true);
  }
}, { decorations: (v) => v.decorations });

const indentRules: Record<string, Record<string, string>> = {};
for (let n = 1; n <= MAX_INDENT; n++) indentRules[`.cm-line.cm-ind-${n}`] = { paddingLeft: `calc(8px + ${n}ch)`, textIndent: `-${n}ch` };

/**
 * What a code editor is expected to do (the same pieces as CodeMirror's basicSetup), tuned the way VS Code behaves:
 * four-space indentation, Tab indents, long lines wrap instead of being cut, folding arrows only on hover.
 */
const editorSetup: Extension = [
  lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(),
  foldGutter({ openText: "\u2304", closedText: "\u203a" }),
  drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true), indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }), bracketMatching(), closeBrackets(),
  rectangularSelection(), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(),
  indentUnit.of("    "), EditorState.tabSize.of(4), EditorView.lineWrapping, hangingIndent,
  keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap, indentWithTab]),
];

const theme = EditorView.theme({
  // The editor fills its whole panel: one background from the first line to the bottom edge, no seam below the code.
  "&": { height: "100%", fontSize: "13.5px" },
  "&.cm-editor": { backgroundColor: "#1e2128" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.65", overflow: "auto", scrollbarWidth: "thin", scrollbarColor: "#3b4252 transparent" },
  ".cm-content": { padding: "8px 0 32px" },
  ".cm-line": { padding: "0 12px 0 8px" },
  ...indentRules,
  // Gutters: compact, like VS Code. The line numbers are quiet, the folding arrows only appear on hover.
  "&.cm-editor .cm-gutters": { backgroundColor: "#1e2128", border: "none", color: "#9aa3b5" },
  "&.cm-editor .cm-gutterElement": { color: "#9aa3b5" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 4px 0 2px", minWidth: "24px", fontSize: "12.5px" },
  "&.cm-editor .cm-activeLineGutter": { backgroundColor: "transparent" },
  "&.cm-editor.cm-focused .cm-activeLineGutter": { color: "#d4d9e3" },
  ".cm-foldGutter .cm-gutterElement": { width: "12px", padding: "0", textAlign: "center", opacity: "0", transition: "opacity 120ms", cursor: "pointer" },
  ".cm-gutters:hover .cm-foldGutter .cm-gutterElement": { opacity: "0.9" },
  ".cm-bp-gutter": { width: "14px", cursor: "pointer" },
  ".cm-gutter-lint": { display: "none" },
  ".cm-bp": { color: "#f87171", fontSize: "12px", paddingLeft: "1px" },
  "&.cm-editor .cm-activeLine": { backgroundColor: "transparent" },
  "&.cm-editor.cm-focused .cm-activeLine": { backgroundColor: "rgba(255, 255, 255, 0.045)" },
  "&.cm-editor .cm-cursor": { borderLeftColor: "#e6e9ef", borderLeftWidth: "2px" },
  "&.cm-editor .cm-selectionBackground, &.cm-editor.cm-focused .cm-selectionBackground": { backgroundColor: "rgba(80, 132, 255, 0.32)" },
  ".cm-exec-line": { backgroundColor: "#30313c", boxShadow: "inset 3px 0 0 #facc15" },
  // The line picked in another panel: a clear amber band, different from the execution line's bar.
  ".cm-linked-line": { backgroundColor: "rgba(250, 204, 21, 0.28)", boxShadow: "inset 3px 0 0 #fde047, inset 0 0 0 1px rgba(250, 204, 21, 0.55)" },
  ".cm-linked-node": { backgroundColor: "rgba(250, 204, 21, 0.22)", outline: "1px solid rgba(250, 204, 21, 0.7)", borderRadius: "2px" },
}, { dark: true });

export function Editor({ controller }: { controller: Controller }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);

  useEffect(() => {
    const el = host.current!;
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    const mount = document.createElement("div");
    mount.className = "cm-host";
    mount.style.height = "100%"; // CSSOM, not an inline style attribute: the strict CSP allows it
    shadow.replaceChildren(mount);
    const ed = new EditorView({
      doc: useApp.getState().source,
      root: shadow,
      parent: mount,
      extensions: [
        breakpointGutter((line) => controller.toggleBreakpoint(line)),
        editorSetup, cpp(), oneDark, accessibleSyntax, theme,
        cppLanguage.data.of({ autocomplete: completeFromList([...C_WORDS.map((w) => ({ label: w, type: "keyword" })), ...LIBC.map((f) => ({ label: f, type: "function" }))]) }),
        cppLanguage.data.of({ autocomplete: completeAnyWord }),
        autocompletion(),
        lineDecoration("cm-exec-line", execLine),
        lineDecoration("cm-linked-line", linkedLine),
        nodeMark,
        EditorView.contentAttributes.of({ "aria-label": "C code editor", "data-testid": "editor" }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((t) => t.annotation(external))) controller.setSource(u.state.doc.toString());
          if (u.selectionSet && u.transactions.some((t) => t.isUserEvent("select"))) {
            const sel = u.state.selection.main;
            useApp.setState({ selectedLine: u.state.doc.lineAt(sel.head).number, selectedAddress: null });
            const src = useApp.getState().compilerIndex?.src;
            if (src) {
              let from = sel.from, to = sel.to;
              if (from === to) {
                // A caret in the blank space around a line (or on its last character) means "this line": select the
                // line's own code, so the match is its statement and not the whole function around it.
                const line = u.state.doc.lineAt(from), text = line.text;
                const first = text.length - text.trimStart().length, last = text.trimEnd().length - 1;
                if (last >= first) { const col = from - line.from; if (col < first || col >= last) { from = line.from + first; to = line.from + last + 1; } }
              }
              controller.selectSource({ start: src.utf8(from), end: src.utf8(to) });
            }
          }
        }),
      ],
    });
    const setFixture = (event: Event) => {
      const source: unknown = (event as CustomEvent).detail;
      if (typeof source === "string") ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: source } });
    };
    if (import.meta.env.MODE === "test") ed.contentDOM.addEventListener("itm-test-source", setFixture);
    view.current = ed;
    // The editor scrolls when the program is longer than its box: that region must be reachable by keyboard.
    ed.scrollDOM.tabIndex = 0;
    ed.scrollDOM.setAttribute("role", "region");
    ed.scrollDOM.setAttribute("aria-label", "C code (scrollable)");

    // Scroll the editor only: EditorView.scrollIntoView would also scroll the page.
    const reveal = (pos: number) => {
      if (pos > ed.state.doc.length) return;
      const block = ed.lineBlockAt(pos), sc = ed.scrollDOM;
      if (block.top < sc.scrollTop || block.bottom > sc.scrollTop + sc.clientHeight) sc.scrollTop = Math.max(0, block.top - sc.clientHeight / 3);
    };

    // Store -> editor: execution line, linked line, breakpoints, compiler diagnostics.
    const sync = (s = useApp.getState()) => {
      const doc = ed.state.doc;
      const diags: Diagnostic[] = (s.build?.compile.diagnostics ?? [])
        .filter((d) => d.line >= 1 && d.line <= doc.lines && d.severity !== "note")
        .map((d) => {
          const line = doc.line(d.line);
          const from = Math.min(line.from + Math.max(0, d.column - 1), line.to);
          return { from, to: Math.min(from + 1, line.to), severity: d.severity === "warning" ? "warning" : "error", message: d.message };
        });
      ed.dispatch(setDiagnostics(ed.state, diags));
      // The compile story and the compiler view show the selection, not the execution.
      const compiling = s.workspace === "compiler" || s.workspace === "story";
      const runLine = !s.stale && !compiling ? markerLine(s) || null : null;
      ed.dispatch({
        effects: [
          execLine.of(runLine),
          linkedLine.of(s.selectedAddress !== null ? s.program?.lines?.at(s.selectedAddress) || null : null),
          breakpointsEffect.of(s.breakpoints),
          nodeRange.of(compiling && s.linked && s.compilerIndex && !s.stale
            ? { from: s.compilerIndex.src.utf16(s.linked.range.start), to: s.compilerIndex.src.utf16(s.linked.range.end) } : null),
        ],
      });
    };
    sync();
    const unsub = useApp.subscribe((s, prev) => {
      if (s.source !== prev.source && s.source !== ed.state.doc.toString()) {
        ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: s.source }, annotations: external.of(true) });
      }
      if (s.view !== prev.view || s.stale !== prev.stale || s.breakpoints !== prev.breakpoints || s.build !== prev.build ||
        s.selectedAddress !== prev.selectedAddress || s.linked !== prev.linked || s.workspace !== prev.workspace ||
        s.walk !== prev.walk || s.mode !== prev.mode || s.program !== prev.program) sync(s);
      if (s.linked && s.linked !== prev.linked && s.compilerIndex) reveal(s.compilerIndex.src.utf16(s.linked.range.start));
      const now = s.workspace === "compiler" || s.workspace === "story" ? 0 : markerLine(s);
      if (now && now !== markerLine(prev) && now <= ed.state.doc.lines) reveal(ed.state.doc.line(now).from);
      const picked = s.selectedAddress !== null ? s.program?.lines?.at(s.selectedAddress) || 0 : 0;
      if (picked && s.selectedAddress !== prev.selectedAddress && picked <= ed.state.doc.lines) reveal(ed.state.doc.line(picked).from);
    });
    return () => {
      if (import.meta.env.MODE === "test") ed.contentDOM.removeEventListener("itm-test-source", setFixture);
      unsub(); ed.destroy(); view.current = null;
    };
  }, [controller]);

  return <div className="editor" ref={host} />;
}
