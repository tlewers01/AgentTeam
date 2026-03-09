import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class ZigParser extends TreeSitterParser {
  readonly language = "zig";

  constructor() {
    super("zig");
  }

  supportedExtensions(): string[] {
    return [".zig"];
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
    for (const node of findDescendantsByType(root, "FnProto")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const parent = node.parent;
      const [lineStart, lineEnd] = getLineRange(parent ?? node);
      const params = this.extractParams(node, source);
      functions.push({ name, lineStart, lineEnd, params });
    }

    // Struct/enum/union declarations via const Foo = struct { ... }
    for (const node of findDescendantsByType(root, "VarDecl")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const init = node.childForFieldName("init");
      if (!init) continue;

      const initText = getNodeText(init, source).trim();
      if (initText.startsWith("struct") || initText.startsWith("enum") || initText.startsWith("union")) {
        const [lineStart, lineEnd] = getLineRange(node);
        const methods: FunctionDef[] = [];
        for (const fn of findDescendantsByType(init, "FnProto")) {
          const fname = getFieldText(fn, "name", source);
          if (fname) {
            const [fStart, fEnd] = getLineRange(fn.parent ?? fn);
            methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: [] });
          }
        }
        classes.push({ name, lineStart, lineEnd, methods });
      }
    }

    // @import calls
    for (const node of findDescendantsByType(root, "BuiltinCallExpr")) {
      const text = getNodeText(node, source);
      const match = text.match(/@import\("([^"]+)"\)/);
      if (match) {
        imports.push({ module: match[1], symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }

    return { filePath, language: "zig", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const params = findDescendantsByType(node, "ParamDecl");
    return params.map((p) => {
      const name = getFieldText(p, "name", source);
      return name || getNodeText(p, source).split(":")[0].trim();
    });
  }
}
