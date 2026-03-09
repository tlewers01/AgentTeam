import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class LuaParser extends TreeSitterParser {
  readonly language = "lua";

  constructor() {
    super("lua");
  }

  supportedExtensions(): string[] {
    return [".lua"];
  }

  protected extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const root = tree.rootNode;
    const functions: FunctionDef[] = [];
    const imports: ImportDef[] = [];

    // Function declarations: function name() ... end
    for (const node of findDescendantsByType(root, "function_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const params = this.extractParams(node, source);
      functions.push({ name, lineStart, lineEnd, params });
    }

    // Local function declarations: local function name() ... end
    for (const node of findDescendantsByType(root, "local_function_declaration_statement")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const params = this.extractParams(node, source);
      functions.push({ name, lineStart, lineEnd, params });
    }

    // require() calls
    for (const node of findDescendantsByType(root, "function_call")) {
      const text = getNodeText(node, source);
      const match = text.match(/require\s*\(\s*['"]([^'"]+)['"]\s*\)/);
      if (match) {
        imports.push({ module: match[1], symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }

    return { filePath, language: "lua", functions, classes: [], imports, functionCalls: [], docstrings: [], errors: [] };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const params = node.childForFieldName("parameters");
    if (!params) return [];
    return params.namedChildren
      .filter((p) => p.type === "identifier")
      .map((p) => getNodeText(p, source));
  }
}
