import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, ClassDef } from "./base-parser.js";

export class JsonParser extends TreeSitterParser {
  readonly language = "json";

  constructor() {
    super("json");
  }

  supportedExtensions(): string[] {
    return [".json"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const classes: ClassDef[] = [];

    // Extract top-level keys as "classes" for structural overview
    const topObject = findDescendantsByType(root, "object")[0];
    if (topObject) {
      for (const pair of findDescendantsByType(topObject, "pair")) {
        if (pair.parent !== topObject) continue; // only top-level
        const key = pair.childForFieldName("key");
        if (key) {
          const name = getNodeText(key, source).replace(/"/g, "");
          const [lineStart, lineEnd] = getLineRange(pair);
          classes.push({ name, lineStart, lineEnd, methods: [] });
        }
      }
    }

    return { filePath, language: "json", functions: [], classes, imports: [], functionCalls: [], docstrings: [], errors: [] };
  }
}
