import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class CParser extends TreeSitterParser {
  readonly language: string = "c";

  constructor() {
    super("c");
  }

  supportedExtensions(): string[] {
    return [".c", ".h"];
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

    // Function definitions
    for (const node of findDescendantsByType(root, "function_definition")) {
      const declarator = node.childForFieldName("declarator");
      if (!declarator) continue;
      const name = this.extractDeclaratorName(declarator, source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const params = this.extractParams(declarator, source);
      functions.push({ name, lineStart, lineEnd, params });
    }

    // Struct/union/enum declarations
    for (const node of findDescendantsByType(root, "struct_specifier")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];
      const body = node.childForFieldName("body");
      if (body) {
        for (const field of findDescendantsByType(body, "field_declaration")) {
          const fdecl = field.childForFieldName("declarator");
          if (fdecl) {
            const fname = this.extractDeclaratorName(fdecl, source);
            if (fname) {
              const [fStart, fEnd] = getLineRange(field);
              methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: [] });
            }
          }
        }
      }
      classes.push({ name, lineStart, lineEnd, methods });
    }

    for (const node of findDescendantsByType(root, "enum_specifier")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      classes.push({ name, lineStart, lineEnd, methods: [] });
    }

    // #include directives
    for (const node of findDescendantsByType(root, "preproc_include")) {
      const path = node.childForFieldName("path");
      if (path) {
        const module = getNodeText(path, source).replace(/[<>"]/g, "");
        imports.push({ module, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }

    return { filePath, language: this.language, functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }

  protected extractDeclaratorName(node: Parser.SyntaxNode, source: string): string | null {
    if (node.type === "identifier") return getNodeText(node, source);
    if (node.type === "function_declarator") {
      const decl = node.childForFieldName("declarator");
      return decl ? this.extractDeclaratorName(decl, source) : null;
    }
    if (node.type === "pointer_declarator") {
      const decl = node.childForFieldName("declarator");
      return decl ? this.extractDeclaratorName(decl, source) : null;
    }
    return getFieldText(node, "name", source);
  }

  protected extractParams(declarator: Parser.SyntaxNode, source: string): string[] {
    const paramList = findDescendantsByType(declarator, "parameter_list")[0];
    if (!paramList) return [];
    return findDescendantsByType(paramList, "parameter_declaration").map((p) => {
      const decl = p.childForFieldName("declarator");
      if (decl) return this.extractDeclaratorName(decl, source) ?? getNodeText(p, source);
      return getNodeText(p, source);
    });
  }
}

export class CppParser extends CParser {
  override readonly language = "cpp";

  constructor() {
    super();
    (this as unknown as { grammarName: string }).grammarName = "cpp";
  }

  override supportedExtensions(): string[] {
    return [".cpp", ".cc", ".cxx", ".hpp", ".hxx"];
  }

  protected override extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    const result = super.extractStructure(tree, source, filePath);
    result.language = "cpp";

    const root = tree.rootNode;

    // Class declarations (C++ specific)
    for (const node of findDescendantsByType(root, "class_specifier")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      const body = node.childForFieldName("body");
      if (body) {
        for (const fn of findDescendantsByType(body, "function_definition")) {
          const declarator = fn.childForFieldName("declarator");
          if (!declarator) continue;
          const fname = this.extractDeclaratorName(declarator, source);
          if (fname) {
            const [fStart, fEnd] = getLineRange(fn);
            methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: this.extractParams(declarator, source) });
          }
        }
      }
      result.classes.push({ name, lineStart, lineEnd, methods });
    }

    // Namespace declarations
    for (const node of findDescendantsByType(root, "namespace_definition")) {
      const name = getFieldText(node, "name", source);
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        result.classes.push({ name, lineStart, lineEnd, methods: [] });
      }
    }

    return result;
  }
}
