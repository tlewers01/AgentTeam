import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class SwiftParser extends TreeSitterParser {
  readonly language = "swift";

  constructor() {
    super("swift");
  }

  supportedExtensions(): string[] {
    return [".swift"];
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

    // Function declarations
    for (const node of findDescendantsByType(root, "function_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      functions.push({ name, lineStart, lineEnd, params: this.extractParams(node, source) });
    }

    // Class declarations
    for (const node of findDescendantsByType(root, "class_declaration")) {
      const cls = this.extractClassLike(node, source);
      if (cls) classes.push(cls);
    }

    // Struct declarations
    for (const node of findDescendantsByType(root, "struct_declaration")) {
      const cls = this.extractClassLike(node, source);
      if (cls) classes.push(cls);
    }

    // Enum declarations
    for (const node of findDescendantsByType(root, "enum_declaration")) {
      const cls = this.extractClassLike(node, source);
      if (cls) classes.push(cls);
    }

    // Protocol declarations
    for (const node of findDescendantsByType(root, "protocol_declaration")) {
      const cls = this.extractClassLike(node, source);
      if (cls) classes.push(cls);
    }

    // Import declarations
    for (const node of findDescendantsByType(root, "import_declaration")) {
      const text = getNodeText(node, source).replace(/^import\s+/, "").trim();
      imports.push({ module: text, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
    }

    return { filePath, language: "swift", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }

  private extractClassLike(node: Parser.SyntaxNode, source: string): ClassDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;
    const [lineStart, lineEnd] = getLineRange(node);
    const methods: FunctionDef[] = [];

    const body = node.childForFieldName("body");
    if (body) {
      for (const fn of findDescendantsByType(body, "function_declaration")) {
        const fname = getFieldText(fn, "name", source);
        if (fname) {
          const [fStart, fEnd] = getLineRange(fn);
          methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: this.extractParams(fn, source) });
        }
      }
    }
    return { name, lineStart, lineEnd, methods };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const paramClause = findDescendantsByType(node, "parameter")[0]?.parent;
    if (!paramClause) return [];
    return findDescendantsByType(paramClause, "parameter").map((p) => {
      const name = getFieldText(p, "name", source);
      return name || getNodeText(p, source).split(":")[0].trim();
    });
  }
}
