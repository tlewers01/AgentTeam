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

export class CSharpParser extends TreeSitterParser {
  readonly language = "csharp";

  constructor() {
    super("c_sharp");
  }

  supportedExtensions(): string[] {
    return [".cs"];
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

    // Using directives
    for (const node of findDescendantsByType(root, "using_directive")) {
      const nameNode =
        node.childForFieldName("name") || node.namedChild(0);
      if (nameNode) {
        imports.push({
          module: getNodeText(nameNode, source),
          symbols: [],
          context: "top-level",
          line: node.startPosition.row + 1,
        });
      }
    }

    // Class declarations
    for (const node of findDescendantsByType(root, "class_declaration")) {
      const cls = this.extractClass(node, source);
      if (cls) {
        classes.push(cls);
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

    // Interface declarations
    for (const node of findDescendantsByType(root, "interface_declaration")) {
      const name = getFieldText(node, "name", source);
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        classes.push({ name, lineStart, lineEnd, methods: [] });
      }
    }

    // Struct declarations
    for (const node of findDescendantsByType(root, "struct_declaration")) {
      const cls = this.extractClass(node, source);
      if (cls) classes.push(cls);
    }

    // Top-level methods (outside classes, C# 9+)
    for (const node of findChildrenByType(root, "global_statement")) {
      const methodNodes = findDescendantsByType(node, "local_function_statement");
      for (const mNode of methodNodes) {
        const fn = this.extractMethod(mNode, source);
        if (fn) functions.push(fn);
      }
    }

    return {
      filePath,
      language: "csharp",
      functions,
      classes,
      imports,
      functionCalls: allCalls,
      docstrings,
      errors: [],
    };
  }

  private extractClass(
    node: Parser.SyntaxNode,
    source: string,
  ): ClassDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;

    const [lineStart, lineEnd] = getLineRange(node);

    // Base class / interfaces
    const baseList = node.childForFieldName("bases");
    const baseClasses: string[] = [];
    if (baseList) {
      for (const child of baseList.namedChildren) {
        baseClasses.push(getNodeText(child, source));
      }
    }

    // Methods
    const body = node.childForFieldName("body");
    const methods: FunctionDef[] = [];
    if (body) {
      for (const child of findDescendantsByType(body, "method_declaration")) {
        const fn = this.extractMethod(child, source);
        if (fn) methods.push(fn);
      }
      // Constructors
      for (const child of findDescendantsByType(body, "constructor_declaration")) {
        const [mStart, mEnd] = getLineRange(child);
        methods.push({
          name: ".ctor",
          lineStart: mStart,
          lineEnd: mEnd,
          params: this.extractParams(child, source),
        });
      }
      // Properties (as zero-param methods)
      for (const child of findDescendantsByType(body, "property_declaration")) {
        const propName = getFieldText(child, "name", source);
        if (propName) {
          const [pStart, pEnd] = getLineRange(child);
          methods.push({ name: propName, lineStart: pStart, lineEnd: pEnd, params: [] });
        }
      }
    }

    return { name, lineStart, lineEnd, baseClasses, methods };
  }

  private extractMethod(
    node: Parser.SyntaxNode,
    source: string,
  ): FunctionDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;

    const [lineStart, lineEnd] = getLineRange(node);
    const params = this.extractParams(node, source);
    const isAsync = getNodeText(node, source).includes("async ");
    const docstring = this.extractXmlDoc(node, source);

    return { name, lineStart, lineEnd, params, isAsync, docstring };
  }

  private extractParams(node: Parser.SyntaxNode, source: string): string[] {
    const paramList = node.childForFieldName("parameters");
    if (!paramList) return [];
    return paramList.namedChildren
      .filter((p) => p.type === "parameter")
      .map((p) => {
        const name = getFieldText(p, "name", source);
        return name || getNodeText(p, source);
      });
  }

  private extractXmlDoc(
    node: Parser.SyntaxNode,
    source: string,
  ): string | undefined {
    // Look for XML doc comment preceding the node
    const prev = node.previousNamedSibling;
    if (prev?.type === "comment") {
      const text = getNodeText(prev, source);
      if (text.startsWith("///")) {
        return text
          .split("\n")
          .map((l) => l.replace(/^\s*\/\/\/\s?/, ""))
          .join(" ")
          .replace(/<[^>]+>/g, "")
          .trim();
      }
    }
    return undefined;
  }
}
