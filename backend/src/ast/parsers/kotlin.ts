import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class KotlinParser extends TreeSitterParser {
  readonly language = "kotlin";

  constructor() {
    super("kotlin");
  }

  supportedExtensions(): string[] {
    return [".kt", ".kts"];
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

    // Function declarations
    for (const node of findDescendantsByType(root, "function_declaration")) {
      const name = this.getName(node, source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const params = this.extractParams(node, source);
      const isAsync = getNodeText(node, source).includes("suspend ");
      functions.push({ name, lineStart, lineEnd, params, isAsync });
    }

    // Class declarations
    for (const node of findDescendantsByType(root, "class_declaration")) {
      const name = this.getName(node, source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];
      const body = node.childForFieldName("body") ?? findDescendantsByType(node, "class_body")[0];
      if (body) {
        for (const fn of findDescendantsByType(body, "function_declaration")) {
          const fname = this.getName(fn, source);
          if (fname) {
            const [fStart, fEnd] = getLineRange(fn);
            methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: this.extractParams(fn, source) });
          }
        }
      }
      classes.push({ name, lineStart, lineEnd, methods });
    }

    // Object declarations
    for (const node of findDescendantsByType(root, "object_declaration")) {
      const name = this.getName(node, source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      classes.push({ name, lineStart, lineEnd, methods: [] });
    }

    // Import statements
    for (const node of findDescendantsByType(root, "import_header")) {
      const id = findDescendantsByType(node, "identifier")[0];
      if (id) {
        imports.push({ module: getNodeText(id, source), symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }

    return { filePath, language: "kotlin", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }

  private getName(node: Parser.SyntaxNode, source: string): string | null {
    return getFieldText(node, "name", source) ?? (
      findDescendantsByType(node, "simple_identifier")[0]
        ? getNodeText(findDescendantsByType(node, "simple_identifier")[0], source)
        : null
    );
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const paramList = findDescendantsByType(node, "function_value_parameters")[0];
    if (!paramList) return [];
    return findDescendantsByType(paramList, "parameter").map((p) => {
      const name = findDescendantsByType(p, "simple_identifier")[0];
      return name ? getNodeText(name, source) : getNodeText(p, source);
    });
  }
}
