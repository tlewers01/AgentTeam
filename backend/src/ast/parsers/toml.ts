import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, ClassDef } from "./base-parser.js";

export class TomlParser extends TreeSitterParser {
  readonly language = "toml";

  constructor() {
    super("toml");
  }

  supportedExtensions(): string[] {
    return [".toml"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const classes: ClassDef[] = [];

    // Tables as "classes"
    for (const node of findDescendantsByType(root, "table")) {
      const header = findDescendantsByType(node, "bare_key")[0] ??
        findDescendantsByType(node, "dotted_key")[0];
      if (header) {
        const name = getNodeText(header, source);
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name, lineStart, lineEnd, methods: [] });
      }
    }

    // Array tables
    for (const node of findDescendantsByType(root, "table_array_element")) {
      const header = findDescendantsByType(node, "bare_key")[0] ??
        findDescendantsByType(node, "dotted_key")[0];
      if (header) {
        const name = getNodeText(header, source);
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name: `[[${name}]]`, lineStart, lineEnd, methods: [] });
      }
    }

    return { filePath, language: "toml", functions: [], classes, imports: [], functionCalls: [], docstrings: [], errors: [] };
  }
}
