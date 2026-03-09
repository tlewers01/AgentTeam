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

export class PythonParser extends TreeSitterParser {
  readonly language = "python";

  constructor() {
    super("python");
  }

  supportedExtensions(): string[] {
    return [".py"];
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
    const allCalls = [];

    // Top-level function definitions
    for (const node of findChildrenByType(root, "function_definition")) {
      const fn = this.extractFunction(node, source);
      if (fn) {
        functions.push(fn);
        if (fn.docstring) {
          docstrings.push({
            symbolName: fn.name,
            symbolType: "function",
            docstring: fn.docstring,
            lineNumber: fn.lineStart,
          });
        }
        // Extract calls from function body
        const body = node.childForFieldName("body");
        if (body) {
          allCalls.push(...extractCallsFromNode(body, source, ["call"], fn.name));
        }
      }
    }

    // Class definitions
    for (const node of findChildrenByType(root, "class_definition")) {
      const cls = this.extractClass(node, source);
      if (cls) {
        classes.push(cls);
        if (cls.docstring) {
          docstrings.push({
            symbolName: cls.name,
            symbolType: "class",
            docstring: cls.docstring,
            lineNumber: cls.lineStart,
          });
        }
        // Extract calls from methods
        for (const method of cls.methods) {
          if (method.docstring) {
            docstrings.push({
              symbolName: `${cls.name}.${method.name}`,
              symbolType: "method",
              docstring: method.docstring,
              lineNumber: method.lineStart,
            });
          }
        }
      }
    }

    // Import statements
    for (const node of findDescendantsByType(root, "import_statement")) {
      const imp = this.extractImport(node, source);
      if (imp) imports.push(imp);
    }
    for (const node of findDescendantsByType(root, "import_from_statement")) {
      const imp = this.extractFromImport(node, source);
      if (imp) imports.push(imp);
    }

    return {
      filePath,
      language: "python",
      functions,
      classes,
      imports,
      functionCalls: allCalls,
      docstrings,
      errors: [],
    };
  }

  private extractFunction(
    node: Parser.SyntaxNode,
    source: string,
  ): FunctionDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;

    const [lineStart, lineEnd] = getLineRange(node);
    const params = this.extractParams(node, source);
    const decorators = this.extractDecorators(node, source);
    const isAsync = node.parent?.type === "decorated_definition"
      ? node.parent.children.some((c) => getNodeText(c, source).includes("async"))
      : source.slice(node.startIndex - 6, node.startIndex).includes("async");
    const docstring = this.extractDocstring(node, source);

    return { name, lineStart, lineEnd, params, decorators, isAsync, docstring };
  }

  private extractClass(
    node: Parser.SyntaxNode,
    source: string,
  ): ClassDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;

    const [lineStart, lineEnd] = getLineRange(node);

    // Base classes
    const argList = node.childForFieldName("superclasses");
    const baseClasses: string[] = [];
    if (argList) {
      for (const child of argList.namedChildren) {
        baseClasses.push(getNodeText(child, source));
      }
    }

    // Methods
    const body = node.childForFieldName("body");
    const methods: FunctionDef[] = [];
    if (body) {
      for (const child of findChildrenByType(body, "function_definition")) {
        const fn = this.extractFunction(child, source);
        if (fn) methods.push(fn);
      }
    }

    const docstring = this.extractDocstring(node, source);

    return { name, lineStart, lineEnd, baseClasses, methods, docstring };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const params = node.childForFieldName("parameters");
    if (!params) return [];
    return params.namedChildren
      .map((p) => getFieldText(p, "name", source) || getNodeText(p, source))
      .filter((p) => p !== "self" && p !== "cls");
  }

  private extractDecorators(
    node: Parser.SyntaxNode,
    source: string,
  ): string[] {
    const parent = node.parent;
    if (parent?.type !== "decorated_definition") return [];
    return findChildrenByType(parent, "decorator").map((d) =>
      getNodeText(d, source),
    );
  }

  private extractDocstring(
    node: Parser.SyntaxNode,
    source: string,
  ): string | undefined {
    const body = node.childForFieldName("body");
    if (!body) return undefined;
    const firstChild = body.namedChild(0);
    if (
      firstChild?.type === "expression_statement" &&
      firstChild.namedChild(0)?.type === "string"
    ) {
      const raw = getNodeText(firstChild.namedChild(0)!, source);
      // Strip triple quotes
      return raw.replace(/^("""|''')\s*/, "").replace(/\s*("""|''')$/, "").trim();
    }
    return undefined;
  }

  private extractImport(
    node: Parser.SyntaxNode,
    source: string,
  ): ImportDef | null {
    const nameNode = node.namedChild(0);
    if (!nameNode) return null;
    return {
      module: getNodeText(nameNode, source),
      symbols: [],
      context: "top-level",
      line: node.startPosition.row + 1,
    };
  }

  private extractFromImport(
    node: Parser.SyntaxNode,
    source: string,
  ): ImportDef | null {
    const moduleName = getFieldText(node, "module_name", source);
    if (!moduleName) return null;

    const symbols: string[] = [];
    for (const child of node.namedChildren) {
      if (child.type === "dotted_name" && child !== node.childForFieldName("module_name")) {
        symbols.push(getNodeText(child, source));
      } else if (child.type === "aliased_import") {
        const name = child.namedChild(0);
        if (name) symbols.push(getNodeText(name, source));
      }
    }

    return {
      module: moduleName,
      symbols,
      context: "top-level",
      line: node.startPosition.row + 1,
    };
  }
}
