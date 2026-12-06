import type { Node, NodeOfType } from "../ast.ts";
import { setNodeProperty } from "../ast.ts";

export type ModuleLowererOptions = {
  program: NodeOfType<"Program">;
  templateStatements: Node[];
  prepareNamedMapCallbacks(): void;
  transformTopLevelStatement(statement: Node): Node | Node[];
  injectRuntimeImports(): void;
};

/**
 * Coordinates whole-module lowering while keeping statement, keyed-list, and
 * runtime import semantics in their dedicated passes.
 */
export class ModuleLowerer {
  constructor(private readonly options: ModuleLowererOptions) {}

  transformProgram(): void {
    // Resolve named JSX-producing map callbacks before lowering mutates the AST.
    this.options.prepareNamedMapCallbacks();

    const transformedBody = this.options.program.body.flatMap((statement) => {
      const transformed = this.options.transformTopLevelStatement(statement);
      return Array.isArray(transformed) ? transformed : [transformed];
    });

    // Initialize module-scoped template factories before user code can invoke
    // components during module evaluation.
    setNodeProperty(this.options.program, "body", [
      ...this.options.templateStatements,
      ...transformedBody,
    ]);
    this.options.injectRuntimeImports();
  }
}
