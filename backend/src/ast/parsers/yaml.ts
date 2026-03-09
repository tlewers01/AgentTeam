import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, ClassDef } from "./base-parser.js";

export class YamlParser extends TreeSitterParser {
  readonly language = "yaml";

  constructor() {
    super("yaml");
  }

  supportedExtensions(): string[] {
    return [".yaml", ".yml"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const classes: ClassDef[] = [];

    // Top-level block mapping pairs as "classes"
    for (const node of findDescendantsByType(root, "block_mapping_pair")) {
      // Only top-level (depth 1-2 from root)
      if (node.parent?.parent !== root && node.parent !== root) continue;
      const key = node.childForFieldName("key");
      if (key) {
        const name = getNodeText(key, source);
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name, lineStart, lineEnd, methods: [] });
      }
    }

    return { filePath, language: "yaml", functions: [], classes, imports: [], functionCalls: [], docstrings: [], errors: [] };
  }
}
