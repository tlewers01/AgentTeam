import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef } from "./base-parser.js";

export class VueParser extends TreeSitterParser {
  readonly language = "vue";

  constructor() {
    super("vue");
  }

  supportedExtensions(): string[] {
    return [".vue"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const classes: ClassDef[] = [];

    // Extract top-level sections: template, script, style
    for (const node of root.namedChildren) {
      const tag = node.type;
      if (tag === "template_element" || tag === "script_element" || tag === "style_element") {
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name: tag.replace("_element", ""), lineStart, lineEnd, methods: [] });
      }
    }

    return { filePath, language: "vue", functions: [], classes, imports: [], functionCalls: [], docstrings: [], errors: [] };
  }
}
