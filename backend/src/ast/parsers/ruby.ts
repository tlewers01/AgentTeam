import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findChildrenByType,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type {
  ParsedFile,
  FunctionDef,
  ClassDef,
  ImportDef,
  DocstringEntry,
} from "./base-parser.js";

export class RubyParser extends TreeSitterParser {
  readonly language = "ruby";

  constructor() {
    super("ruby");
  }

  supportedExtensions(): string[] {
    return [".rb"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const functions: FunctionDef[] = [];
    const classes: ClassDef[] = [];
    const imports: ImportDef[] = [];
    const docstrings: DocstringEntry[] = [];

    // Method definitions (top-level)
    for (const node of findChildrenByType(root, "method")) {
      const fn = this.extractMethod(node, source);
      if (fn) functions.push(fn);
    }

    // Class declarations
    for (const node of findDescendantsByType(root, "class")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);

      const baseClasses: string[] = [];
      const superclass = node.childForFieldName("superclass");
      if (superclass) {
        baseClasses.push(getNodeText(superclass, source));
      }

      const body = node.childForFieldName("body");
      const methods: FunctionDef[] = [];
      if (body) {
        for (const m of findDescendantsByType(body, "method")) {
          const fn = this.extractMethod(m, source);
          if (fn) methods.push(fn);
        }
        for (const m of findDescendantsByType(body, "singleton_method")) {
          const fn = this.extractMethod(m, source);
          if (fn) methods.push(fn);
        }
      }

      classes.push({ name, lineStart, lineEnd, baseClasses, methods });
    }

    // Module declarations
    for (const node of findDescendantsByType(root, "module")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);

      const body = node.childForFieldName("body");
      const methods: FunctionDef[] = [];
      if (body) {
        for (const m of findDescendantsByType(body, "method")) {
          const fn = this.extractMethod(m, source);
          if (fn) methods.push(fn);
        }
      }

      classes.push({ name, lineStart, lineEnd, methods });
    }

    // require / require_relative
    for (const node of findDescendantsByType(root, "call")) {
      const method = node.childForFieldName("method");
      if (!method) continue;
      const methodName = getNodeText(method, source);
      if (methodName === "require" || methodName === "require_relative") {
        const args = node.childForFieldName("arguments");
        const firstArg = args?.namedChild(0);
        if (firstArg) {
          const module = getNodeText(firstArg, source).replace(/['":]/g, "");
          imports.push({ module, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
        }
      }
    }

    return { filePath, language: "ruby", functions, classes, imports, functionCalls: [], docstrings, errors: [] };
  }

  private extractMethod(node: Parser.SyntaxNode, source: string): FunctionDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;
    const [lineStart, lineEnd] = getLineRange(node);
    const params = this.extractParams(node, source);
    return { name, lineStart, lineEnd, params };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const params = node.childForFieldName("parameters");
    if (!params) return [];
    return params.namedChildren.map((p) => {
      const name = getFieldText(p, "name", source);
      return name || getNodeText(p, source);
    });
  }
}
