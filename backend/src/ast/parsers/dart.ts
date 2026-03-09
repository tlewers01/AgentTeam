import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class DartParser extends TreeSitterParser {
  readonly language = "dart";

  constructor() {
    super("dart");
  }

  supportedExtensions(): string[] {
    return [".dart"];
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

    // Top-level function declarations
    for (const node of findDescendantsByType(root, "function_signature")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const parent = node.parent;
      const [lineStart, lineEnd] = getLineRange(parent ?? node);
      const isAsync = parent ? getNodeText(parent, source).includes("async") : false;
      functions.push({ name, lineStart, lineEnd, params: this.extractParams(node, source), isAsync });
    }

    // Class declarations
    for (const node of findDescendantsByType(root, "class_definition")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      const body = node.childForFieldName("body");
      if (body) {
        for (const m of findDescendantsByType(body, "method_signature")) {
          const mname = getFieldText(m, "name", source);
          if (mname) {
            const [mStart, mEnd] = getLineRange(m.parent ?? m);
            methods.push({ name: mname, lineStart: mStart, lineEnd: mEnd, params: this.extractParams(m, source) });
          }
        }
      }

      const baseClasses: string[] = [];
      const superclass = node.childForFieldName("superclass");
      if (superclass) baseClasses.push(getNodeText(superclass, source));

      classes.push({ name, lineStart, lineEnd, baseClasses, methods });
    }

    // Enum declarations
    for (const node of findDescendantsByType(root, "enum_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      classes.push({ name, lineStart, lineEnd, methods: [] });
    }

    // Import directives
    for (const node of findDescendantsByType(root, "import_or_export")) {
      const text = getNodeText(node, source);
      if (text.startsWith("import")) {
        const match = text.match(/['"]([^'"]+)['"]/);
        if (match) {
          imports.push({ module: match[1], symbols: [], context: "top-level", line: node.startPosition.row + 1 });
        }
      }
    }

    return { filePath, language: "dart", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const paramList = findDescendantsByType(node, "formal_parameter_list")[0];
    if (!paramList) return [];
    return findDescendantsByType(paramList, "formal_parameter").map((p) => {
      const name = getFieldText(p, "name", source);
      return name || getNodeText(p, source).trim();
    });
  }
}
