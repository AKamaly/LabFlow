// The localization guard. Finds user-visible English left in .tsx source instead of the catalog.
// Node only: used by guard.test.ts, never bundled into the renderer.
import fs from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

export interface Finding {
  file: string;
  line: number;
  text: string;
  kind: 'jsx-text' | 'attr' | 'child' | 'call' | 'prop' | 'literal';
  /** Source offsets of the literal (for tooling). */
  start: number;
  end: number;
}

/** JSX attributes whose string values a user reads. */
export const USER_ATTRS = new Set(['ariaLabel', 'title', 'placeholder', 'aria-label', 'alt', 'label', 'tooltip', 'hint', 'heading', 'emptyText', 'message', 'caption', 'description']);
/** Object keys whose string values a user reads (menus, buttons, columns). */
export const USER_KEYS = new Set(['label', 'title', 'placeholder', 'tip', 'tooltip', 'hint', 'message', 'heading', 'caption', 'description', 'empty', 'help', 'confirm', 'header']);
/** Calls whose first string argument a user reads. */
export const USER_CALLS = new Set(['toast', 'alert', 'confirm', 'prompt']);
/** JSX attributes that never hold text a user reads. */
const CODE_ATTR = /^(className|class|key|id|role|type|htmlFor|name|style|data-.*|aria-(?!label|description|valuetext|roledescription).*|href|src|rel|target|autoComplete|inputMode|pattern|viewBox|d|fill|stroke.*|transform|points|xmlns|method|accept|dir|lang|wrap|draggable|spellCheck|tabIndex|value|defaultValue|preserveAspectRatio|textAnchor|dominantBaseline|fontFamily|cursor|mode|kind|surface|variant|tone|icon|glyph|name)$/;
/** Calls whose string arguments are code: selectors, keys, CSS, undo-group names, catalog lookups. */
const CODE_CALLS = new Set(['t', 'tr', 'tk', 'applyOps', 'applyPick', 'includes', 'startsWith', 'endsWith', 'querySelector', 'querySelectorAll', 'closest', 'matchMedia', 'getPropertyValue', 'setProperty', 'addEventListener', 'removeEventListener', 'getElementById', 'createElement', 'split', 'replace', 'join', 'token', 'cssVar', 'Error', 'error', 'warn', 'log', 'debug',
  // Undo-group names: DocStore keeps them for undo; the user never reads them.
  'apply', 'setConfig', 'patch', 'set', 'addNodeAt', 'setPort', 'onApply', 'update', 'meta']);
/** CSS colour keywords and values that look like words. */
const CSS_LIKE = /^(?:var\(|\d+px |[A-Z][a-z]+Text$|Canvas$|Highlight$|AccentColor$|ButtonFace$|ButtonBorder$|\(prefers-)/;

export interface Allowlist {
  /** Exact strings that are data, ids, units or product names. */
  strings: string[];
  /** Path prefixes (posix, relative to the scan root) that are dev-only. */
  skip: string[];
  /** Strings allowed in one file only: data such as a default document name. */
  files?: Record<string, string[]>;
}

const LETTER = /\p{L}/u;
/** Reads like words: a capitalised word, two words, or a sentence ending. */
export function looksLikeWords(s: string): boolean {
  const t = s.trim();
  if (!LETTER.test(t) || CSS_LIKE.test(t)) return false;
  if (/^[a-z0-9 _-]+$/.test(t) && t.includes('-')) return false;   // class names
  if (/^[a-z]+:$/.test(t)) return false;                              // id prefixes such as pair:
  if (/^[.#[]/.test(t)) return false;                                 // CSS selectors, id suffixes such as .tun:
  return /^[A-Z][a-z]/.test(t) || /\p{L}{2,}[ ,.:;!?…]+\p{L}{2,}/u.test(t) || /\p{L}[.…:?]$/u.test(t) || /[^\x00-\x7F]/.test(t.replace(/[…›×·→←‹–]/g, ''));
}
const ID_LIKE = /^[a-z][a-zA-Z0-9]*(?:[._:/#-][a-zA-Z0-9]+)+$/;      // num.add, lf-classic:panel, a/b

/** True when a literal is something a user would read as words. */
export function isUserText(s: string, allow: Set<string>): boolean {
  const t = s.trim();
  if (!t || !LETTER.test(t)) return false;
  if (allow.has(t)) return false;
  if (ID_LIKE.test(t)) return false;
  return true;
}

type Leaf = ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression;

/** The literal leaves of an expression a user would read: strings, templates, and both arms of ?:, ||, ?? and +. */
function literalLeaves(e: ts.Expression | undefined, out: Leaf[]): void {
  if (!e) return;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e)) out.push(e);
  else if (ts.isConditionalExpression(e)) {
    literalLeaves(e.whenTrue, out);
    literalLeaves(e.whenFalse, out);
  } else if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.BarBarToken || e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || e.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
    literalLeaves(e.left, out);
    literalLeaves(e.right, out);
  } else if (ts.isParenthesizedExpression(e)) literalLeaves(e.expression, out);
}

function leafText(l: Leaf): string {
  return ts.isTemplateExpression(l) ? [l.head.text, ...l.templateSpans.map((x) => x.literal.text)].join(' ') : l.text;
}

function attrName(n: ts.JsxAttribute): string {
  return ts.isIdentifier(n.name) ? n.name.text : n.name.getText();
}

function keyName(n: ts.PropertyName): string | null {
  if (ts.isIdentifier(n) || ts.isStringLiteral(n)) return n.text;
  return null;
}

function calleeName(e: ts.Expression): string | null {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
}

/** A template whose fixed parts hold a word next to a space, such as `${n} error${s}` (not `lf-x ${y}`). */
function templateHasWords(n: ts.TemplateExpression): boolean {
  const parts = [n.head.text, ...n.templateSpans.map((x) => x.literal.text)];
  const joined = parts.join(' ').trim();
  if (/^[a-z0-9 _-]+$/.test(joined) && joined.includes('-')) return false;
  return parts.some((p) => /(^|\s)\p{L}{3,}/u.test(p) && /\s/.test(p));
}

/** Scans one .tsx source text. */
export function scanSource(file: string, src: string, allow: Set<string>): Finding[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Finding[] = [];
  const reported = new Set<number>();
  const add = (node: ts.Node, text: string, kind: Finding['kind']) => {
    if (!isUserText(text, allow)) return;
    const start = node.getStart(sf);
    const line = sf.getLineAndCharacterOfPosition(start).line + 1;
    found.push({ file, line, text: text.trim(), kind, start, end: node.end });
  };
  // Every string literal that reads like words, outside code positions (the structural checks below
  // cover JSX text, user attributes, toasts and label-like keys; this catches the rest).
  const literals = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isLiteralTypeNode(n) || ts.isElementAccessExpression(n)) return;
    if (ts.isJsxAttribute(n) && CODE_ATTR.test(attrName(n))) return;
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const name = calleeName(n.expression);
      if (name && CODE_CALLS.has(name)) return;
    }
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(n.operatorToken.kind)) return;
    if (ts.isCaseClause(n)) {
      n.statements.forEach(literals);
      return;
    }
    if (ts.isPropertyAssignment(n)) {
      literals(n.initializer);
      return;
    }
    let text: string | null = null;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) text = n.text;
    else if (ts.isTemplateExpression(n)) text = [n.head.text, ...n.templateSpans.map((x) => x.literal.text)].join(' ');
    const words = text !== null && (looksLikeWords(text) || (ts.isTemplateExpression(n) && templateHasWords(n)));
    if (text !== null && words && isUserText(text, allow) && !reported.has(n.getStart(sf))) {
      const start = n.getStart(sf);
      found.push({ file, line: sf.getLineAndCharacterOfPosition(start).line + 1, text: text.trim(), kind: 'literal', start, end: n.end });
    }
    if (ts.isTemplateExpression(n)) n.templateSpans.forEach((x) => literals(x.expression));
    else ts.forEachChild(n, literals);
  };
  const visit = (n: ts.Node): void => {
    const leaves = (e: ts.Expression | undefined, kind: Finding['kind']) => {
      const out: Leaf[] = [];
      literalLeaves(e, out);
      for (const l of out) add(l, leafText(l), kind);
    };
    if (ts.isJsxText(n)) add(n, n.text, 'jsx-text');
    else if (ts.isJsxAttribute(n) && USER_ATTRS.has(attrName(n)) && n.initializer) {
      if (ts.isStringLiteral(n.initializer)) add(n.initializer, n.initializer.text, 'attr');
      else if (ts.isJsxExpression(n.initializer)) leaves(n.initializer.expression, 'attr');
    } else if (ts.isJsxExpression(n) && n.parent && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) {
      leaves(n.expression, 'child');
    } else if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name && USER_CALLS.has(name) && n.arguments[0]) leaves(n.arguments[0], 'call');
    } else if (ts.isPropertyAssignment(n)) {
      const k = keyName(n.name);
      if (k && USER_KEYS.has(k)) leaves(n.initializer, 'prop');
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  for (const f of found) reported.add(f.start);
  literals(sf);
  // One finding per literal.
  const seen = new Set<string>();
  return found.filter((f) => {
    const k = `${f.start}:${f.text}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function listFiles(dir: string, ext: string[]): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p, ext));
    else if (ext.some((x) => e.name.endsWith(x)) && !e.name.includes('.test.')) out.push(p);
  }
  return out;
}

/** Scans every .tsx file under root, skipping the allowlist's dev-only folders. */
export function scanTree(root: string, base: string, allowlist: Allowlist): Finding[] {
  const allow = new Set(allowlist.strings);
  const out: Finding[] = [];
  for (const f of listFiles(root, ['.tsx'])) {
    const rel = relative(base, f).split(sep).join('/');
    if (allowlist.skip.some((s) => rel.startsWith(s))) continue;
    const own = allowlist.files?.[rel];
    out.push(...scanSource(rel, fs.readFileSync(f, 'utf8'), own ? new Set([...allow, ...own]) : allow));
  }
  return out;
}
