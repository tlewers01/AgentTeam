import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class CssParser extends TreeSitterParser {
  readonly language = "css";

  constructor() {
    super("css");
  }

  supportedExtensions(): string[] {
    return [".css"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const classes: ClassDef[] = [];
    const imports: ImportDef[] = [];

    // Rule sets (selectors as "classes")
    for (const node of findDescendantsByType(root, "rule_set")) {
      const selectors = node.childForFieldName("selectors");
      if (selectors) {
        const name = getNodeText(selectors, source).trim();
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name, lineStart, lineEnd, methods: [] });
      }
    }

    // @import rules
    for (const node of findDescendantsByType(root, "import_statement")) {
      const text = getNodeText(node, source);
      const match = text.match(/['"]([^'"]+)['"]/);
      if (match) {
        imports.push({ module: match[1], symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }

    return { filePath, language: "css", functions: [], classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }
}
