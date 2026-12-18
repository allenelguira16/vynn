export type AstNode = { type: string; start: number; end: number; [key: string]: unknown };
export type SourceEdit = { start: number; end: number; content: string };
export type MarkedFunction = {
  fn: AstNode; directive: AstNode; parent: AstNode | null; ordinal: number; id: string; exportName: string;
};
export type ServerFunctionTarget = "client" | "server";
export type ServerFunctionMetadata = { id: string; moduleId: string; exportName: string };
export type TransformServerFunctionsOptions = {
  /** Absolute project root used to produce stable module-relative IDs. */
  root: string;
  /** Whether to emit a browser RPC reference or a server implementation reference. */
  target: ServerFunctionTarget;
  /** Optional build-tool virtual module used to configure the runtime. */
  runtimeModule?: string;
};
export type TransformServerFunctionsResult = { code: string; map: null; functions: ServerFunctionMetadata[] };
export type LexicalScope = {
  parent: LexicalScope | null; kind: "module" | "function" | "block"; bindings: Map<string, LexicalBinding>;
};
export type LexicalBinding = { name: string; scope: LexicalScope };
export type ParentInfo = { parent: AstNode; key: string };
export type ScopeAnalysis = {
  moduleScope: LexicalScope; scopeByNode: WeakMap<object, LexicalScope>; parentByNode: WeakMap<object, ParentInfo>;
};
