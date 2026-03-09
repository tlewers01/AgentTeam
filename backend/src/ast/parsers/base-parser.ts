// ── Parsed AST data structures ──

export interface FunctionDef {
  name: string;
  lineStart: number;
  lineEnd: number;
  params: string[];
  decorators?: string[];
  isAsync?: boolean;
  docstring?: string;
}

export interface ClassDef {
  name: string;
  lineStart: number;
  lineEnd?: number;
  baseClasses?: string[];
  methods: FunctionDef[];
  docstring?: string;
}

export interface ImportDef {
  module: string;
  symbols: string[];
  alias?: string;
  context: "top-level" | "conditional" | "function" | "class";
  line: number;
}

export interface CallSite {
  callerFunction: string;
  callerClass?: string;
  calleeName: string;
  calleeModule?: string;
  callType: "function" | "method";
  lineNumber: number;
  callExpression: string;
}

export interface DocstringEntry {
  symbolName: string;
  symbolType: "function" | "class" | "method" | "module";
  docstring: string;
  lineNumber: number;
}

export interface ParsedFile {
  filePath: string;
  language: string;
  functions: FunctionDef[];
  classes: ClassDef[];
  imports: ImportDef[];
  functionCalls: CallSite[];
  docstrings: DocstringEntry[];
  errors: string[];
}

// ── Abstract parser interface ──

export abstract class LanguageParser {
  abstract readonly language: string;

  abstract supportedExtensions(): string[];

  abstract parse(filePath: string, source: string): ParsedFile;
}
