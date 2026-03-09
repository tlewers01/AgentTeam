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

export class JavaScriptParser extends TreeSitterParser {
  readonly language: string = "javascript";

  constructor() {
    super("javascript");
  }

  supportedExtensions(): string[] {
    return [".js", ".jsx"];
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

    // Function declarations
    for (const node of findDescendantsByType(root, "function_declaration")) {
      const fn = this.extractFunction(node, source);
      if (fn) {
        functions.push(fn);
        allCalls.push(
          ...extractCallsFromNode(node, source, ["call_expression"], fn.name),
        );
      }
    }

    // Arrow functions and function expressions assigned to variables
    for (const node of findDescendantsByType(root, "variable_declarator")) {
      const value = node.childForFieldName("value");
      if (
        value &&
        (value.type === "arrow_function" || value.type === "function")
      ) {
        const name = getFieldText(node, "name", source);
        if (name) {
          const [lineStart, lineEnd] = getLineRange(value);
          const params = this.extractParams(value, source);
          const isAsync = getNodeText(value, source).startsWith("async");
          functions.push({ name, lineStart, lineEnd, params, isAsync });
          allCalls.push(
            ...extractCallsFromNode(value, source, ["call_expression"], name),
          );
        }
      }
    }

    // Class declarations
    for (const node of findDescendantsByType(root, "class_declaration")) {
      const cls = this.extractClass(node, source);
      if (cls) classes.push(cls);
    }

    // Import statements
    for (const node of findDescendantsByType(root, "import_statement")) {
      const imp = this.extractImport(node, source);
      if (imp) imports.push(imp);
    }

    // Require calls (CommonJS)
    for (const node of findDescendantsByType(root, "call_expression")) {
      const funcNode = node.childForFieldName("function");
      if (funcNode && getNodeText(funcNode, source) === "require") {
        const args = node.childForFieldName("arguments");
        const firstArg = args?.namedChild(0);
        if (firstArg?.type === "string") {
          const module = getNodeText(firstArg, source).replace(/['"]/g, "");
          imports.push({
            module,
            symbols: [],
            context: "top-level",
            line: node.startPosition.row + 1,
          });
        }
      }
    }

    return {
      filePath,
      language: "javascript",
      functions,
      classes,
      imports,
      functionCalls: allCalls,
      docstrings,
      errors: [],
    };
  }

  protected extractFunction(
    node: Parser.SyntaxNode,
    source: string,
  ): FunctionDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;

    const [lineStart, lineEnd] = getLineRange(node);
    const params = this.extractParams(node, source);
    const isAsync = getNodeText(node, source).startsWith("async");

    return { name, lineStart, lineEnd, params, isAsync };
  }

  protected extractClass(
    node: Parser.SyntaxNode,
    source: string,
  ): ClassDef | null {
    const name = getFieldText(node, "name", source);
    if (!name) return null;

    const [lineStart, lineEnd] = getLineRange(node);

    // extends clause
    const heritage = node.childForFieldName("heritage");
    const baseClasses: string[] = [];
    if (heritage) {
      baseClasses.push(getNodeText(heritage, source).replace(/^extends\s+/, ""));
    }

    // Methods
    const body = node.childForFieldName("body");
    const methods: FunctionDef[] = [];
    if (body) {
      for (const child of findChildrenByType(body, "method_definition")) {
        const methodName = getFieldText(child, "name", source);
        if (methodName) {
          const [mStart, mEnd] = getLineRange(child);
          const mParams = this.extractParams(child, source);
          methods.push({
            name: methodName,
            lineStart: mStart,
            lineEnd: mEnd,
            params: mParams,
          });
        }
      }
    }

    return { name, lineStart, lineEnd, baseClasses, methods };
  }

  protected extractParams(
    node: Parser.SyntaxNode,
    source: string,
  ): string[] {
    const params =
      node.childForFieldName("parameters") ||
      node.childForFieldName("formal_parameters");
    if (!params) return [];
    return params.namedChildren.map((p) => {
      // Handle destructuring, rest params, defaults
      if (p.type === "identifier") return getNodeText(p, source);
      if (p.type === "assignment_pattern") {
        const left = p.childForFieldName("left");
        return left ? getNodeText(left, source) : getNodeText(p, source);
      }
      if (p.type === "rest_pattern") {
        return `...${getNodeText(p.namedChild(0)!, source)}`;
      }
      return getNodeText(p, source);
    });
  }

  protected extractImport(
    node: Parser.SyntaxNode,
    source: string,
  ): ImportDef | null {
    const sourceNode = node.childForFieldName("source");
    if (!sourceNode) return null;
    const module = getNodeText(sourceNode, source).replace(/['"]/g, "");

    const symbols: string[] = [];
    // Named imports: import { a, b } from '...'
    for (const child of node.namedChildren) {
      if (child.type === "import_clause") {
        for (const specifier of child.namedChildren) {
          if (specifier.type === "named_imports") {
            for (const s of specifier.namedChildren) {
              if (s.type === "import_specifier") {
                const name = s.childForFieldName("name");
                if (name) symbols.push(getNodeText(name, source));
              }
            }
          } else if (specifier.type === "identifier") {
            symbols.push(getNodeText(specifier, source));
          }
        }
      }
    }

    return {
      module,
      symbols,
      context: "top-level",
      line: node.startPosition.row + 1,
    };
  }
}
