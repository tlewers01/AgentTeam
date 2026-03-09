import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class OcamlParser extends TreeSitterParser {
  readonly language = "ocaml";

  constructor() {
    super("ocaml");
  }

  supportedExtensions(): string[] {
    return [".ml", ".mli"];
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

    // Let bindings (value/function definitions)
    for (const node of findDescendantsByType(root, "let_binding")) {
      const pattern = node.childForFieldName("pattern") ?? node.namedChild(0);
      if (pattern) {
        const name = getNodeText(pattern, source).split(/\s/)[0];
        if (name && /^[a-z_]/.test(name)) {
          const [lineStart, lineEnd] = getLineRange(node);
          functions.push({ name, lineStart, lineEnd, params: [] });
        }
      }
    }

    // Type definitions
    for (const node of findDescendantsByType(root, "type_definition")) {
      for (const binding of findDescendantsByType(node, "type_binding")) {
        const name = binding.childForFieldName("name") ?? binding.namedChild(0);
        if (name) {
          const [lineStart, lineEnd] = getLineRange(node);
          classes.push({ name: getNodeText(name, source), lineStart, lineEnd, methods: [] });
        }
      }
    }

    // Module definitions
    for (const node of findDescendantsByType(root, "module_definition")) {
      const name = node.childForFieldName("name") ?? node.namedChild(0);
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name: getNodeText(name, source), lineStart, lineEnd, methods: [] });
      }
    }

    // Open declarations (imports)
    for (const node of findDescendantsByType(root, "open_module")) {
      const modulePath = node.namedChild(0);
      if (modulePath) {
        imports.push({
          module: getNodeText(modulePath, source),
          symbols: [],
          context: "top-level",
          line: node.startPosition.row + 1,
        });
      }
    }

    return { filePath, language: "ocaml", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }
}
