import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class ScalaParser extends TreeSitterParser {
  readonly language = "scala";

  constructor() {
    super("scala");
  }

  supportedExtensions(): string[] {
    return [".scala", ".sc"];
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

    // Function definitions
    for (const node of findDescendantsByType(root, "function_definition")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      functions.push({ name, lineStart, lineEnd, params: this.extractParams(node, source) });
    }

    // Val definitions (can hold lambdas)
    for (const node of findDescendantsByType(root, "val_definition")) {
      const pat = node.childForFieldName("pattern");
      if (pat) {
        const name = getNodeText(pat, source);
        const [lineStart, lineEnd] = getLineRange(node);
        functions.push({ name, lineStart, lineEnd, params: [] });
      }
    }

    // Class definitions
    for (const node of findDescendantsByType(root, "class_definition")) {
      const cls = this.extractClassLike(node, source);
      if (cls) classes.push(cls);
    }

    // Object definitions
    for (const node of findDescendantsByType(root, "object_definition")) {
      const cls = this.extractClassLike(node, source);
      if (cls) classes.push(cls);
    }

    // Trait definitions
    for (const node of findDescendantsByType(root, "trait_definition")) {
      const cls = this.extractClassLike(node, source);
      if (cls) classes.push(cls);
    }

    // Import declarations
    for (const node of findDescendantsByType(root, "import_declaration")) {
      const text = getNodeText(node, source).replace(/^import\s+/, "").trim();
      imports.push({ module: text, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
    }

    return { filePath, language: "scala", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }

  private extractClassLike(node: Parser.SyntaxNode, source: string): ClassDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;
    const [lineStart, lineEnd] = getLineRange(node);
    const methods: FunctionDef[] = [];

    const body = node.childForFieldName("body");
    if (body) {
      for (const fn of findDescendantsByType(body, "function_definition")) {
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
    const paramClause = findDescendantsByType(node, "parameters")[0];
    if (!paramClause) return [];
    return findDescendantsByType(paramClause, "parameter").map((p) => {
      const name = getFieldText(p, "name", source);
      return name || getNodeText(p, source).split(":")[0].trim();
    });
  }
}
