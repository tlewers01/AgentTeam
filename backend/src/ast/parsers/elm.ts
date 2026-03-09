import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class ElmParser extends TreeSitterParser {
  readonly language = "elm";

  constructor() {
    super("elm");
  }

  supportedExtensions(): string[] {
    return [".elm"];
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

    // Value declarations (functions)
    for (const node of findDescendantsByType(root, "value_declaration")) {
      const pattern = node.childForFieldName("functionDeclarationLeft") ?? node.namedChild(0);
      if (pattern) {
        const name = pattern.namedChild(0);
        if (name) {
          const fname = getNodeText(name, source);
          const [lineStart, lineEnd] = getLineRange(node);
          functions.push({ name: fname, lineStart, lineEnd, params: [] });
        }
      }
    }

    // Type declarations
    for (const node of findDescendantsByType(root, "type_declaration")) {
      const name = node.namedChild(0);
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name: getNodeText(name, source), lineStart, lineEnd, methods: [] });
      }
    }

    // Type alias declarations
    for (const node of findDescendantsByType(root, "type_alias_declaration")) {
      const name = node.namedChild(0);
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name: getNodeText(name, source), lineStart, lineEnd, methods: [] });
      }
    }

    // Import declarations
    for (const node of findDescendantsByType(root, "import_clause")) {
      const moduleName = node.namedChild(0);
      if (moduleName) {
        imports.push({
          module: getNodeText(moduleName, source),
          symbols: [],
          context: "top-level",
          line: node.startPosition.row + 1,
        });
      }
    }

    return { filePath, language: "elm", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }
}
