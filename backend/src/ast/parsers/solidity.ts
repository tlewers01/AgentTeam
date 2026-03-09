import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class SolidityParser extends TreeSitterParser {
  readonly language = "solidity";

  constructor() {
    super("solidity");
  }

  supportedExtensions(): string[] {
    return [".sol"];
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

    // Contract definitions
    for (const node of findDescendantsByType(root, "contract_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      const body = node.childForFieldName("body");
      if (body) {
        for (const fn of findDescendantsByType(body, "function_definition")) {
          const fname = getFieldText(fn, "name", source);
          if (fname) {
            const [fStart, fEnd] = getLineRange(fn);
            methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: [] });
          }
        }
      }

      const baseClasses: string[] = [];
      const inheritance = node.childForFieldName("inheritance");
      if (inheritance) {
        for (const child of inheritance.namedChildren) {
          baseClasses.push(getNodeText(child, source));
        }
      }

      classes.push({ name, lineStart, lineEnd, baseClasses, methods });
    }

    // Interface definitions
    for (const node of findDescendantsByType(root, "interface_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      classes.push({ name, lineStart, lineEnd, methods: [] });
    }

    // Import directives
    for (const node of findDescendantsByType(root, "import_directive")) {
      const text = getNodeText(node, source);
      const match = text.match(/['"]([^'"]+)['"]/);
      if (match) {
        imports.push({ module: match[1], symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }

    return { filePath, language: "solidity", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }
}
