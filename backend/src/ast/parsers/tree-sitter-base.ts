import Parser from "web-tree-sitter";
import { resolve } from "path";
import {
  LanguageParser,
  type ParsedFile,
  type CallSite,
} from "./base-parser.js";

let parserInitialized = false;

/**
 * Initialize the web-tree-sitter WASM runtime. Must be called once before parsing.
 */
export async function initTreeSitter(): Promise<void> {
  if (parserInitialized) return;
  await Parser.init();
  parserInitialized = true;
}

/**
 * Resolve the path to a pre-built grammar WASM file from tree-sitter-wasms package.
 */
export function grammarPath(grammarName: string): string {
  // tree-sitter-wasms stores WASMs in its `out/` directory
  return resolve(
    import.meta.dirname,
    "..",
    "..",
    "node_modules",
    "tree-sitter-wasms",
    "out",
    `tree-sitter-${grammarName}.wasm`,
  );
}

/**
 * Load a tree-sitter language from a WASM file.
 */
export async function loadLanguage(grammarName: string): Promise<Parser.Language> {
  await initTreeSitter();
  return Parser.Language.load(grammarPath(grammarName));
}

// ── Node utilities ──

export function getNodeText(node: Parser.SyntaxNode, source: string): string {
  return source.slice(node.startIndex, node.endIndex);
}

export function getFieldText(
  node: Parser.SyntaxNode,
  fieldName: string,
  source: string,
): string | null {
  const child = node.childForFieldName(fieldName);
  return child ? getNodeText(child, source) : null;
}

export function findChildrenByType(
  node: Parser.SyntaxNode,
  nodeType: string,
): Parser.SyntaxNode[] {
  return node.namedChildren.filter((c) => c.type === nodeType);
}

export function findDescendantsByType(
  node: Parser.SyntaxNode,
  nodeType: string,
): Parser.SyntaxNode[] {
  const results: Parser.SyntaxNode[] = [];
  const stack = [node];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.type === nodeType) {
      results.push(current);
    }
    for (let i = current.namedChildCount - 1; i >= 0; i--) {
      stack.push(current.namedChild(i)!);
    }
  }
  return results;
}

/** Get 1-indexed line range for a node. */
export function getLineRange(node: Parser.SyntaxNode): [number, number] {
  return [node.startPosition.row + 1, node.endPosition.row + 1];
}

/**
 * Extract function calls from within a function body node.
 */
export function extractCallsFromNode(
  bodyNode: Parser.SyntaxNode,
  source: string,
  callNodeTypes: string[],
  callerFunction: string,
  callerClass?: string,
): CallSite[] {
  const calls: CallSite[] = [];

  for (const nodeType of callNodeTypes) {
    const callNodes = findDescendantsByType(bodyNode, nodeType);
    for (const callNode of callNodes) {
      const info = extractCalleeInfo(callNode, source);
      if (info) {
        calls.push({
          callerFunction,
          callerClass,
          calleeName: info.name,
          calleeModule: info.module,
          callType: info.callType,
          lineNumber: callNode.startPosition.row + 1,
          callExpression: getNodeText(callNode, source).slice(0, 100),
        });
      }
    }
  }

  return calls;
}

/**
 * Extract callee name and module from a call expression node.
 */
function extractCalleeInfo(
  callNode: Parser.SyntaxNode,
  source: string,
): { name: string; module?: string; callType: "function" | "method" } | null {
  // Try getting the "function" field (most languages use this)
  const funcNode =
    callNode.childForFieldName("function") ||
    callNode.childForFieldName("name") ||
    callNode.namedChild(0);

  if (!funcNode) return null;

  const text = getNodeText(funcNode, source);
  if (!text) return null;

  // method call: obj.method() or module.func()
  if (text.includes(".")) {
    const parts = text.split(".");
    const name = parts.pop()!;
    const module = parts.join(".");
    return { name, module, callType: "method" };
  }

  return { name: text, callType: "function" };
}

/**
 * Base class for tree-sitter parsers using WASM grammars.
 */
export abstract class TreeSitterParser extends LanguageParser {
  protected parser: Parser | null = null;
  protected lang: Parser.Language | null = null;
  private readonly grammarName: string;

  constructor(grammarName: string) {
    super();
    this.grammarName = grammarName;
  }

  /**
   * Ensure the parser is initialized with the language grammar.
   */
  async ensureReady(): Promise<void> {
    if (this.parser && this.lang) return;
    await initTreeSitter();
    this.lang = await loadLanguage(this.grammarName);
    this.parser = new Parser();
    this.parser.setLanguage(this.lang);
  }

  parse(filePath: string, source: string): ParsedFile {
    if (!this.parser || !this.lang) {
      throw new Error(
        `Parser not initialized. Call ensureReady() first for ${this.language}`,
      );
    }

    const tree = this.parser.parse(source);
    try {
      const result = this.extractStructure(tree, source, filePath);
      if (tree.rootNode.hasError) {
        result.errors.push("Parse tree contains syntax errors");
      }
      return result;
    } finally {
      tree.delete();
    }
  }

  /**
   * Language-specific AST extraction. Implemented by each language parser.
   */
  protected abstract extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile;
}
