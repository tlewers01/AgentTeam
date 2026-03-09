import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class ObjCParser extends TreeSitterParser {
  readonly language = "objc";

  constructor() {
    super("objc");
  }

  supportedExtensions(): string[] {
    return [".m", ".mm"];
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

    // C-style function definitions
    for (const node of findDescendantsByType(root, "function_definition")) {
      const declarator = node.childForFieldName("declarator");
      if (!declarator) continue;
      // Try to get function name from declarator
      const ids = findDescendantsByType(declarator, "identifier");
      const name = ids.length > 0 ? getNodeText(ids[0], source) : null;
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        functions.push({ name, lineStart, lineEnd, params: [] });
      }
    }

    // @interface declarations
    for (const node of findDescendantsByType(root, "class_interface")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      for (const m of findDescendantsByType(node, "method_declaration")) {
        const selector = findDescendantsByType(m, "keyword_selector")[0] ??
          findDescendantsByType(m, "identifier")[0];
        if (selector) {
          const mname = getNodeText(selector, source).replace(/:/g, ":");
          const [mStart, mEnd] = getLineRange(m);
          methods.push({ name: mname, lineStart: mStart, lineEnd: mEnd, params: [] });
        }
      }

      const baseClasses: string[] = [];
      const superclass = node.childForFieldName("superclass");
      if (superclass) baseClasses.push(getNodeText(superclass, source));

      classes.push({ name, lineStart, lineEnd, baseClasses, methods });
    }

    // @implementation
    for (const node of findDescendantsByType(root, "class_implementation")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      for (const m of findDescendantsByType(node, "method_definition")) {
        const selector = findDescendantsByType(m, "keyword_selector")[0] ??
          findDescendantsByType(m, "identifier")[0];
        if (selector) {
          const mname = getNodeText(selector, source).replace(/:/g, ":");
          const [mStart, mEnd] = getLineRange(m);
          methods.push({ name: mname, lineStart: mStart, lineEnd: mEnd, params: [] });
        }
      }

      classes.push({ name, lineStart, lineEnd, methods });
    }

    // #import directives
    for (const node of findDescendantsByType(root, "preproc_import")) {
      const path = node.childForFieldName("path");
      if (path) {
        const module = getNodeText(path, source).replace(/[<>"]/g, "");
        imports.push({ module, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }
    for (const node of findDescendantsByType(root, "preproc_include")) {
      const path = node.childForFieldName("path");
      if (path) {
        const module = getNodeText(path, source).replace(/[<>"]/g, "");
        imports.push({ module, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }

    return { filePath, language: "objc", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }
}
