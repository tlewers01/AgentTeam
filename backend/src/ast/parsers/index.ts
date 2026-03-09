import { registerParser } from "./parser-factory.js";
import { PythonParser } from "./python.js";
import { JavaScriptParser } from "./javascript.js";
import { TypeScriptParser, TsxParser } from "./typescript-parser.js";
import { CSharpParser } from "./csharp.js";
import { GoParser } from "./go.js";
import { RustParser } from "./rust.js";
import { JavaParser } from "./java.js";
import { RubyParser } from "./ruby.js";
import { PhpParser } from "./php.js";
import { KotlinParser } from "./kotlin.js";
import { SwiftParser } from "./swift.js";
import { DartParser } from "./dart.js";
import { ScalaParser } from "./scala.js";
import { LuaParser } from "./lua.js";
import { ZigParser } from "./zig.js";
import { ElixirParser } from "./elixir.js";
import { CParser, CppParser } from "./c.js";
import { BashParser } from "./bash.js";
import { CssParser } from "./css.js";
import { HtmlParser } from "./html.js";
import { JsonParser } from "./json-parser.js";
import { TomlParser } from "./toml.js";
import { YamlParser } from "./yaml.js";
import { VueParser } from "./vue.js";
import { ElmParser } from "./elm.js";
import { OcamlParser } from "./ocaml.js";
import { SolidityParser } from "./solidity.js";
import { ObjCParser } from "./objc.js";

let registered = false;

/**
 * Register all built-in language parsers. Safe to call multiple times.
 */
export function registerAllParsers(): void {
  if (registered) return;
  registered = true;

  // Core languages
  registerParser(PythonParser, [".py"]);
  registerParser(JavaScriptParser, [".js", ".jsx"]);
  registerParser(TypeScriptParser, [".ts"]);
  registerParser(TsxParser, [".tsx"]);
  registerParser(CSharpParser, [".cs"]);
  registerParser(GoParser, [".go"]);
  registerParser(RustParser, [".rs"]);
  registerParser(JavaParser, [".java"]);
  registerParser(RubyParser, [".rb"]);
  registerParser(PhpParser, [".php"]);
  registerParser(KotlinParser, [".kt", ".kts"]);
  registerParser(SwiftParser, [".swift"]);
  registerParser(DartParser, [".dart"]);
  registerParser(ScalaParser, [".scala", ".sc"]);
  registerParser(LuaParser, [".lua"]);
  registerParser(ZigParser, [".zig"]);
  registerParser(ElixirParser, [".ex", ".exs"]);
  registerParser(CParser, [".c", ".h"]);
  registerParser(CppParser, [".cpp", ".cc", ".cxx", ".hpp", ".hxx"]);
  registerParser(ObjCParser, [".m", ".mm"]);

  // Scripting / shell
  registerParser(BashParser, [".sh", ".bash"]);

  // Web / markup / config
  registerParser(CssParser, [".css"]);
  registerParser(HtmlParser, [".html", ".htm"]);
  registerParser(VueParser, [".vue"]);
  registerParser(JsonParser, [".json"]);
  registerParser(TomlParser, [".toml"]);
  registerParser(YamlParser, [".yaml", ".yml"]);

  // Functional / niche
  registerParser(ElmParser, [".elm"]);
  registerParser(OcamlParser, [".ml", ".mli"]);
  registerParser(SolidityParser, [".sol"]);
}

// Re-export factory functions for convenience
export {
  getParserForFile,
  isSupportedFile,
  getSupportedExtensions,
  getLanguageForFile,
} from "./parser-factory.js";
