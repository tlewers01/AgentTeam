import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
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

export class PhpParser extends TreeSitterParser {
  readonly language = "php";

  constructor() {
    super("php");
  }

  supportedExtensions(): string[] {
    return [".php"];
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

    // Function definitions
    for (const node of findDescendantsByType(root, "function_definition")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const params = this.extractParams(node, source);
      const doc = this.extractPhpDoc(node, source);
      functions.push({ name, lineStart, lineEnd, params, docstring: doc });
      if (doc) {
        docstrings.push({ symbolName: name, symbolType: "function", docstring: doc, lineNumber: lineStart });
      }
    }

    // Class declarations
    for (const node of findDescendantsByType(root, "class_declaration")) {
      const cls = this.extractClass(node, source, docstrings);
      if (cls) classes.push(cls);
    }

    // Interface declarations
    for (const node of findDescendantsByType(root, "interface_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];
      const body = node.childForFieldName("body");
      if (body) {
        for (const m of findDescendantsByType(body, "method_declaration")) {
          const fn = this.extractMethodDef(m, source);
          if (fn) methods.push(fn);
        }
      }
      classes.push({ name, lineStart, lineEnd, methods });
    }

    // Trait declarations
    for (const node of findDescendantsByType(root, "trait_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];
      const body = node.childForFieldName("body");
      if (body) {
        for (const m of findDescendantsByType(body, "method_declaration")) {
          const fn = this.extractMethodDef(m, source);
          if (fn) methods.push(fn);
        }
      }
      classes.push({ name, lineStart, lineEnd, methods });
    }

    // use statements (namespace imports)
    for (const node of findDescendantsByType(root, "namespace_use_declaration")) {
      const text = getNodeText(node, source)
        .replace(/^use\s+/, "")
        .replace(/;$/, "")
        .trim();
      imports.push({ module: text, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
    }

    return { filePath, language: "php", functions, classes, imports, functionCalls: [], docstrings, errors: [] };
  }

  private extractClass(
    node: Parser.SyntaxNode,
    source: string,
    docstrings: DocstringEntry[],
  ): ClassDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;
    const [lineStart, lineEnd] = getLineRange(node);

    const baseClasses: string[] = [];
    const baseClause = node.childForFieldName("base_clause");
    if (baseClause) {
      for (const child of baseClause.namedChildren) {
        baseClasses.push(getNodeText(child, source));
      }
    }

    const body = node.childForFieldName("body");
    const methods: FunctionDef[] = [];
    if (body) {
      for (const m of findDescendantsByType(body, "method_declaration")) {
        const fn = this.extractMethodDef(m, source);
        if (fn) {
          methods.push(fn);
          if (fn.docstring) {
            docstrings.push({
              symbolName: `${name}::${fn.name}`,
              symbolType: "method",
              docstring: fn.docstring,
              lineNumber: fn.lineStart,
            });
          }
        }
      }
    }

    return { name, lineStart, lineEnd, baseClasses, methods };
  }

  private extractMethodDef(node: Parser.SyntaxNode, source: string): FunctionDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;
    const [lineStart, lineEnd] = getLineRange(node);
    const params = this.extractParams(node, source);
    const doc = this.extractPhpDoc(node, source);
    return { name, lineStart, lineEnd, params, docstring: doc };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const params = node.childForFieldName("parameters");
    if (!params) return [];
    return findDescendantsByType(params, "simple_parameter").map((p) => {
      const name = getFieldText(p, "name", source);
      return name || getNodeText(p, source);
    });
  }

  private extractPhpDoc(node: Parser.SyntaxNode, source: string): string | undefined {
    const prev = node.previousNamedSibling;
    if (prev?.type === "comment") {
      const text = getNodeText(prev, source);
      if (text.startsWith("/**")) {
        return text
          .replace(/^\/\*\*\s*/, "")
          .replace(/\s*\*\/$/, "")
          .split("\n")
          .map((l) => l.replace(/^\s*\*\s?/, ""))
          .filter((l) => !l.startsWith("@"))
          .join(" ")
          .trim();
      }
    }
    return undefined;
  }
}
