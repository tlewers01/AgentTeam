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

export class GoParser extends TreeSitterParser {
  readonly language = "go";

  constructor() {
    super("go");
  }

  supportedExtensions(): string[] {
    return [".go"];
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

    // Package-level function declarations
    for (const node of findDescendantsByType(root, "function_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const params = this.extractParams(node, source);
      const doc = this.extractGoDoc(node, source);
      functions.push({ name, lineStart, lineEnd, params, docstring: doc });

      if (doc) {
        docstrings.push({ symbolName: name, symbolType: "function", docstring: doc, lineNumber: lineStart });
      }

      const body = node.childForFieldName("body");
      if (body) {
        allCalls.push(...extractCallsFromNode(body, source, ["call_expression"], name));
      }
    }

    // Method declarations (func (r Receiver) Name())
    for (const node of findDescendantsByType(root, "method_declaration")) {
      const name = getFieldText(node, "name", source);
      if (!name) continue;
      const [lineStart, lineEnd] = getLineRange(node);
      const params = this.extractParams(node, source);
      const receiver = node.childForFieldName("receiver");
      const receiverType = receiver ? this.extractReceiverType(receiver, source) : undefined;
      const doc = this.extractGoDoc(node, source);

      functions.push({ name, lineStart, lineEnd, params, docstring: doc });

      if (doc) {
        const qualName = receiverType ? `${receiverType}.${name}` : name;
        docstrings.push({ symbolName: qualName, symbolType: "method", docstring: doc, lineNumber: lineStart });
      }
    }

    // Type declarations (struct, interface)
    for (const node of findDescendantsByType(root, "type_declaration")) {
      for (const spec of findDescendantsByType(node, "type_spec")) {
        const name = getFieldText(spec, "name", source);
        if (!name) continue;
        const [lineStart, lineEnd] = getLineRange(node);
        const typeNode = spec.childForFieldName("type");
        const methods: FunctionDef[] = [];

        if (typeNode?.type === "struct_type") {
          // Extract struct fields as pseudo-methods
          const fieldList = typeNode.childForFieldName("body") ?? findDescendantsByType(typeNode, "field_declaration_list")[0];
          if (fieldList) {
            for (const field of findDescendantsByType(fieldList, "field_declaration")) {
              const fieldName = field.namedChild(0);
              if (fieldName?.type === "field_identifier") {
                const fname = getNodeText(fieldName, source);
                const [fStart, fEnd] = getLineRange(field);
                methods.push({ name: fname, lineStart: fStart, lineEnd: fEnd, params: [] });
              }
            }
          }
          classes.push({ name, lineStart, lineEnd, methods });
        } else if (typeNode?.type === "interface_type") {
          const body = findDescendantsByType(typeNode, "method_spec");
          for (const m of body) {
            const mName = getFieldText(m, "name", source);
            if (mName) {
              const [mStart, mEnd] = getLineRange(m);
              methods.push({ name: mName, lineStart: mStart, lineEnd: mEnd, params: [] });
            }
          }
          classes.push({ name, lineStart, lineEnd, methods });
        } else {
          // Type alias
          classes.push({ name, lineStart, lineEnd, methods: [] });
        }
      }
    }

    // Imports
    for (const node of findDescendantsByType(root, "import_declaration")) {
      const specs = findDescendantsByType(node, "import_spec");
      for (const spec of specs) {
        const path = spec.childForFieldName("path");
        if (path) {
          const module = getNodeText(path, source).replace(/"/g, "");
          const alias = spec.childForFieldName("name");
          imports.push({
            module,
            symbols: [],
            alias: alias ? getNodeText(alias, source) : undefined,
            context: "top-level",
            line: spec.startPosition.row + 1,
          });
        }
      }
    }

    return { filePath, language: "go", functions, classes, imports, functionCalls: allCalls, docstrings, errors: [] };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const params = node.childForFieldName("parameters");
    if (!params) return [];
    return findDescendantsByType(params, "parameter_declaration").map((p) => {
      const name = p.namedChild(0);
      return name ? getNodeText(name, source) : getNodeText(p, source);
    });
  }

  private extractReceiverType(receiver: Parser.SyntaxNode, source: string): string | undefined {
    const params = findDescendantsByType(receiver, "parameter_declaration");
    if (params.length === 0) return undefined;
    const typeNode = params[0].childForFieldName("type") ?? params[0].namedChild(1);
    if (!typeNode) return undefined;
    return getNodeText(typeNode, source).replace(/^\*/, "");
  }

  private extractGoDoc(node: Parser.SyntaxNode, source: string): string | undefined {
    const prev = node.previousNamedSibling;
    if (prev?.type === "comment") {
      const text = getNodeText(prev, source);
      if (text.startsWith("//")) {
        return text.split("\n").map((l) => l.replace(/^\/\/\s?/, "")).join(" ").trim();
      }
    }
    return undefined;
  }
}
