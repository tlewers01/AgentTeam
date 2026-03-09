import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, ClassDef, ImportDef } from "./base-parser.js";

export class HtmlParser extends TreeSitterParser {
  readonly language = "html";

  constructor() {
    super("html");
  }

  supportedExtensions(): string[] {
    return [".html", ".htm"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const classes: ClassDef[] = [];
    const imports: ImportDef[] = [];

    // Extract elements with id attributes as "classes"
    for (const node of findDescendantsByType(root, "element")) {
      const startTag = findDescendantsByType(node, "start_tag")[0];
      if (!startTag) continue;
      for (const attr of findDescendantsByType(startTag, "attribute")) {
        const name = attr.childForFieldName("name");
        const value = attr.childForFieldName("value");
        if (name && getNodeText(name, source) === "id" && value) {
          const id = getNodeText(value, source).replace(/['"]/g, "");
          const [lineStart, lineEnd] = getLineRange(node);
          classes.push({ name: `#${id}`, lineStart, lineEnd, methods: [] });
        }
      }
    }

    // Script/link src/href as imports
    for (const node of findDescendantsByType(root, "element")) {
      const startTag = findDescendantsByType(node, "start_tag")[0] ?? findDescendantsByType(node, "self_closing_tag")[0];
      if (!startTag) continue;
      const tagName = startTag.namedChild(0);
      if (!tagName) continue;
      const tag = getNodeText(tagName, source).toLowerCase();

      if (tag === "script" || tag === "link") {
        for (const attr of findDescendantsByType(startTag, "attribute")) {
          const name = attr.childForFieldName("name");
          const value = attr.childForFieldName("value");
          if (name && value) {
            const attrName = getNodeText(name, source);
            if (attrName === "src" || attrName === "href") {
              const module = getNodeText(value, source).replace(/['"]/g, "");
              imports.push({ module, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
            }
          }
        }
      }
    }

    return { filePath, language: "html", functions: [], classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }
}
