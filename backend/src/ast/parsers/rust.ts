import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findChildrenByType,
  findDescendantsByType,
  getLineRange,
  extractCallsFromNode,
} from "./tree-sitter-base.js";
import type {
  ParsedFile,
  FunctionDef,
  ClassDef,
  ImportDef,
  DocstringEntry,
} from "./base-parser.js";

export class RustParser extends TreeSitterParser {
  readonly language = "rust";

  constructor() {
    super("rust");
  }

  supportedExtensions(): string[] {
    return [".rs"];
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
    const docstrings: DocstringEntry[] = [];
    const allCalls: import("./base-parser.js").CallSite[] = [];

    // Function items
    for (const node of findDescendantsByType(root, "function_item")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const params = this.extractParams(node, source);
      const isAsync = getNodeText(node, source).trimStart().startsWith("async");
      const doc = this.extractDocComment(node, source);
      functions.push({ name, lineStart, lineEnd, params, isAsync, docstring: doc });

      if (doc) {
        docstrings.push({ symbolName: name, symbolType: "function", docstring: doc, lineNumber: lineStart });
      }

      const body = node.childForFieldName("body");
      if (body) {
        allCalls.push(...extractCallsFromNode(body, source, ["call_expression"], name));
      }
    }

    // Struct declarations
    for (const node of findDescendantsByType(root, "struct_item")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      // Extract fields
      const body = node.childForFieldName("body");
      if (body) {
        for (const field of findDescendantsByType(body, "field_declaration")) {
          const fname = getFieldText(field, "name", source);
          if (fname) {
            const [fStart, fEnd] = getLineRange(field);
            methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: [] });
          }
        }
      }

      const doc = this.extractDocComment(node, source);
      classes.push({ name, lineStart, lineEnd, methods, docstring: doc });
      if (doc) {
        docstrings.push({ symbolName: name, symbolType: "class", docstring: doc, lineNumber: lineStart });
      }
    }

    // Enum declarations
    for (const node of findDescendantsByType(root, "enum_item")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      const body = node.childForFieldName("body");
      if (body) {
        for (const variant of findDescendantsByType(body, "enum_variant")) {
          const vname = getFieldText(variant, "name", source);
          if (vname) {
            const [vStart, vEnd] = getLineRange(variant);
            methods.push({ name: vname, lineStart: vStart, lineEnd: vEnd, params: [] });
          }
        }
      }

      classes.push({ name, lineStart, lineEnd, methods });
    }

    // Trait declarations
    for (const node of findDescendantsByType(root, "trait_item")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const methods: FunctionDef[] = [];

      const body = node.childForFieldName("body");
      if (body) {
        for (const fn of findDescendantsByType(body, "function_signature_item")) {
          const fname = getFieldText(fn, "name", source);
          if (fname) {
            const [fStart, fEnd] = getLineRange(fn);
            methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: this.extractParams(fn, source) });
          }
        }
      }

      classes.push({ name, lineStart, lineEnd, methods });
    }

    // Impl blocks — attach methods to existing structs
    for (const node of findDescendantsByType(root, "impl_item")) {
      const typeNode = node.childForFieldName("type");
      const implName = typeNode ? getNodeText(typeNode, source) : null;
      const body = node.childForFieldName("body");
      if (!body || !implName) continue;

      for (const fn of findDescendantsByType(body, "function_item")) {
        const fname = getFieldText(fn, "name", source);
        if (!fname) continue;
        const [fStart, fEnd] = getLineRange(fn);
        const params = this.extractParams(fn, source);
        const isAsync = getNodeText(fn, source).trimStart().startsWith("async");
        const doc = this.extractDocComment(fn, source);

        functions.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params, isAsync, docstring: doc });
        if (doc) {
          docstrings.push({ symbolName: `${implName}::${fname}`, symbolType: "method", docstring: doc, lineNumber: fStart });
        }
      }
    }

    // Use declarations
    for (const node of findDescendantsByType(root, "use_declaration")) {
      const arg = node.childForFieldName("argument");
      if (arg) {
        const module = getNodeText(arg, source);
        imports.push({ module, symbols: [], context: "top-level", line: node.startPosition.row + 1 });
      }
    }

    return { filePath, language: "rust", functions, classes, imports, functionCalls: allCalls, docstrings, errors: [] };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const params = node.childForFieldName("parameters");
    if (!params) return [];
    return params.namedChildren
      .filter((p) => p.type === "parameter" || p.type === "self_parameter")
      .map((p) => {
        if (p.type === "self_parameter") return "self";
        const pat = p.childForFieldName("pattern");
        return pat ? getNodeText(pat, source) : getNodeText(p, source);
      })
      .filter((p) => p !== "self" && p !== "&self" && p !== "&mut self");
  }

  private extractDocComment(node: Parser.SyntaxNode, source: string): string | undefined {
    // Collect consecutive /// comments above the node
    const lines: string[] = [];
    let prev = node.previousNamedSibling;
    while (prev?.type === "line_comment") {
      const text = getNodeText(prev, source);
      if (text.startsWith("///")) {
        lines.unshift(text.replace(/^\/\/\/\s?/, ""));
      } else {
        break;
      }
      prev = prev.previousNamedSibling;
    }
    return lines.length > 0 ? lines.join(" ").trim() : undefined;
  }
}
