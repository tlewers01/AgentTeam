import type Parser from "web-tree-sitter";
import { JavaScriptParser } from "./javascript.js";
import {
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type {
  ParsedFile,
  FunctionDef,
  ClassDef,
} from "./base-parser.js";

/**
 * TypeScript parser — extends JavaScript parser with TS-specific constructs.
 * Uses the TypeScript grammar (not TSX).
 */
export class TypeScriptParser extends JavaScriptParser {
  override readonly language: string = "typescript";

  constructor() {
    // Use TypeScript WASM grammar
    super();
    // Override grammar name via protected field access
    (this as unknown as { grammarName: string }).grammarName = "typescript";
  }

  override supportedExtensions(): string[] {
    return [".ts"];
  }

  protected override extractStructure(
    tree: Parser.Tree,
    source: string,
    filePath: string,
  ): ParsedFile {
    // Get base JS extraction
    const result = super.extractStructure(tree, source, filePath);
    result.language = "typescript";

    // Add TypeScript-specific constructs
    const root = tree.rootNode;

    // Interface declarations
    for (const node of findDescendantsByType(root, "interface_declaration")) {
      const name = getFieldText(node, "name", source);
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        const methods = this.extractInterfaceMethods(node, source);
        result.classes.push({
          name,
          lineStart,
          lineEnd,
          methods,
        });
      }
    }

    // Type alias declarations
    for (const node of findDescendantsByType(root, "type_alias_declaration")) {
      const name = getFieldText(node, "name", source);
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        result.classes.push({
          name,
          lineStart,
          lineEnd,
          methods: [],
        });
      }
    }

    // Enum declarations
    for (const node of findDescendantsByType(root, "enum_declaration")) {
      const name = getFieldText(node, "name", source);
      if (name) {
        const [lineStart, lineEnd] = getLineRange(node);
        result.classes.push({
          name,
          lineStart,
          lineEnd,
          methods: [],
        });
      }
    }

    return result;
  }

  private extractInterfaceMethods(
    node: Parser.SyntaxNode,
    source: string,
  ): FunctionDef[] {
    const methods: FunctionDef[] = [];
    const body = node.childForFieldName("body");
    if (!body) return methods;

    for (const child of body.namedChildren) {
      if (
        child.type === "method_signature" ||
        child.type === "property_signature"
      ) {
        const name = getFieldText(child, "name", source);
        if (name) {
          const [lineStart, lineEnd] = getLineRange(child);
          methods.push({ name, lineStart, lineEnd, params: [] });
        }
      }
    }
    return methods;
  }
}

/**
 * TSX parser — same as TypeScript but uses TSX grammar.
 */
export class TsxParser extends TypeScriptParser {
  override readonly language: string = "typescript";

  constructor() {
    super();
    (this as unknown as { grammarName: string }).grammarName = "tsx";
  }

  override supportedExtensions(): string[] {
    return [".tsx"];
  }
}
