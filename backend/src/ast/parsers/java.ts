import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findChildrenByType,
  findDescendantsByType,
  getLineRange,
  extractCallsFromNode,
} from "./tree-sitter-base.js";
import type {
  ParsedFile,
  FunctionDef,
  ClassDef,
  ImportDef,
  DocstringEntry,
} from "./base-parser.js";

export class JavaParser extends TreeSitterParser {
  readonly language = "java";

  constructor() {
    super("java");
  }

  supportedExtensions(): string[] {
    return [".java"];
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
    const allCalls: import("./base-parser.js").CallSite[] = [];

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
          const fn = this.extractMethod(m, source);
          if (fn) methods.push(fn);
        }
      }
      classes.push({ name, lineStart, lineEnd, methods });
    }

    // Enum declarations
    for (const node of findDescendantsByType(root, "enum_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      const body = node.childForFieldName("body");
      if (body) {
        for (const c of findDescendantsByType(body, "enum_constant")) {
          const cname = getFieldText(c, "name", source);
          if (cname) {
            const [cStart, cEnd] = getLineRange(c);
            methods.push({ name: cname, lineStart: cStart, lineEnd: cEnd, params: [] });
          }
        }
      }
      classes.push({ name, lineStart, lineEnd, methods });
    }

    // Import declarations
    for (const node of findDescendantsByType(root, "import_declaration")) {
      const text = getNodeText(node, source)
        .replace(/^import\s+(static\s+)?/, "")
        .replace(/;$/, "")
        .trim();
      imports.push({ module: text, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
    }

    return { filePath, language: "java", functions, classes, imports, functionCalls: allCalls, docstrings, errors: [] };
  }

  private extractClass(
    node: Parser.SyntaxNode,
    source: string,
    docstrings: DocstringEntry[],
  ): ClassDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;
    const [lineStart, lineEnd] = getLineRange(node);

    // Superclass
    const baseClasses: string[] = [];
    const superclass = node.childForFieldName("superclass");
    if (superclass) {
      baseClasses.push(getNodeText(superclass, source).replace(/^extends\s+/, ""));
    }
    const interfaces = node.childForFieldName("interfaces");
    if (interfaces) {
      for (const child of interfaces.namedChildren) {
        baseClasses.push(getNodeText(child, source));
      }
    }

    const body = node.childForFieldName("body");
    const methods: FunctionDef[] = [];
    if (body) {
      for (const m of findDescendantsByType(body, "method_declaration")) {
        const fn = this.extractMethod(m, source);
        if (fn) {
          methods.push(fn);
          if (fn.docstring) {
            docstrings.push({
              symbolName: `${name}.${fn.name}`,
              symbolType: "method",
              docstring: fn.docstring,
              lineNumber: fn.lineStart,
            });
          }
        }
      }
      for (const c of findDescendantsByType(body, "constructor_declaration")) {
        const [cStart, cEnd] = getLineRange(c);
        methods.push({ name: "<init>", lineStart: cStart, lineEnd: cEnd, params: this.extractParams(c, source) });
      }
    }

    const doc = this.extractJavadoc(node, source);
    if (doc) {
      docstrings.push({ symbolName: name, symbolType: "class", docstring: doc, lineNumber: lineStart });
    }

    return { name, lineStart, lineEnd, baseClasses, methods, docstring: doc };
  }

  private extractMethod(node: Parser.SyntaxNode, source: string): FunctionDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;
    const [lineStart, lineEnd] = getLineRange(node);
    const params = this.extractParams(node, source);
    const doc = this.extractJavadoc(node, source);
    return { name, lineStart, lineEnd, params, docstring: doc };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const params = node.childForFieldName("parameters");
    if (!params) return [];
    return findDescendantsByType(params, "formal_parameter").map((p) => {
      const name = getFieldText(p, "name", source);
      return name || getNodeText(p, source);
    });
  }

  private extractJavadoc(node: Parser.SyntaxNode, source: string): string | undefined {
    const prev = node.previousNamedSibling;
    if (prev?.type === "block_comment") {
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
