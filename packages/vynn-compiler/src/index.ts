/**
 * Public API for the Vynn JSX compiler.
 *
 * Compiler stages and implementation details live under ./compiler. Build
 * tools should depend on these stable transform functions rather than pass
 * internals.
 */
export {
  transformVynnOxc,
  transformVynnOxcWithMap,
} from "./compiler/index.ts";
export type {
  VynnCompilerOptions,
  VynnSourceMap,
  VynnTransformResult,
} from "./compiler/index.ts";
