import type Parser from "web-tree-sitter";
import {
  TreeSitterParser,
  getNodeText,
  getFieldText,
  findDescendantsByType,
  getLineRange,
} from "./tree-sitter-base.js";
import type { ParsedFile, FunctionDef, ClassDef, ImportDef } from "./base-parser.js";

export class ElixirParser extends TreeSitterParser {
  readonly language = "elixir";

  constructor() {
    super("elixir");
  }

  supportedExtensions(): string[] {
    return [".ex", ".exs"];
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

    // Walk all call nodes to find def/defp/defmodule/use/import/alias
    for (const node of findDescendantsByType(root, "call")) {
      const target = node.childForFieldName("target") ?? node.namedChild(0);
      if (!target) continue;
      const targetText = getNodeText(target, source);

      if (targetText === "def" || targetText === "defp") {
        const args = node.childForFieldName("arguments") ?? node.namedChild(1);
        if (args) {
          const firstArg = args.namedChild(0);
          if (firstArg) {
            // def name(params) or def name
            const text = getNodeText(firstArg, source);
            const nameMatch = text.match(/^(\w+)/);
            if (nameMatch) {
              const [lineStart, lineEnd] = getLineRange(node);
              functions.push({ name: nameMatch[1], lineStart, lineEnd, params: [] });
            }
          }
        }
      } else if (targetText === "defmodule") {
        const args = node.childForFieldName("arguments") ?? node.namedChild(1);
        if (args) {
          const alias = args.namedChild(0);
          if (alias) {
            const name = getNodeText(alias, source);
            const [lineStart, lineEnd] = getLineRange(node);
            const methods: FunctionDef[] = [];

            // Find defs inside the do block
            for (const inner of findDescendantsByType(node, "call")) {
              const innerTarget = inner.childForFieldName("target") ?? inner.namedChild(0);
              if (!innerTarget) continue;
              const innerText = getNodeText(innerTarget, source);
              if (innerText === "def" || innerText === "defp") {
                const innerArgs = inner.childForFieldName("arguments") ?? inner.namedChild(1);
                if (innerArgs) {
                  const firstArg = innerArgs.namedChild(0);
                  if (firstArg) {
                    const fnText = getNodeText(firstArg, source);
                    const fnMatch = fnText.match(/^(\w+)/);
                    if (fnMatch) {
                      const [fStart, fEnd] = getLineRange(inner);
                      methods.push({ name: fnMatch[1], lineStart: fStart, lineEnd: fEnd, params: [] });
                    }
                  }
                }
              }
            }

            classes.push({ name, lineStart, lineEnd, methods });
          }
        }
      } else if (targetText === "use" || targetText === "import" || targetText === "alias") {
        const args = node.childForFieldName("arguments") ?? node.namedChild(1);
        if (args) {
          const firstArg = args.namedChild(0);
          if (firstArg) {
            imports.push({
              module: getNodeText(firstArg, source),
              symbols: [],
              context: "top-level",
              line: node.startPosition.row + 1,
            });
          }
        }
      }
    }

    return { filePath, language: "elixir", functions, classes, imports, functionCalls: [], docstrings: [], errors: [] };
  }
}
