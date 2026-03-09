import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef } from "./base-parser.js";

export class BashParser extends TreeSitterParser {
  readonly language = "bash";

  constructor() {
    super("bash");
  }

  supportedExtensions(): string[] {
    return [".sh", ".bash"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const functions: FunctionDef[] = [];

    // Function definitions
    for (const node of findDescendantsByType(root, "function_definition")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      functions.push({ name, lineStart, lineEnd, params: [] });
    }

    return { filePath, language: "bash", functions, classes: [], imports: [], functionCalls: [], docstrings: [], errors: [] };
  }
}
