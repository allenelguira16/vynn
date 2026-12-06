import type { Node, NodeOfType } from "../ast.ts";
import {
  booleanLiteral,
  callExpression,
  cloneNode,
  identifier,
  objectExpression,
  objectProperty,
  stringLiteral,
  variableDeclaration,
  variableDeclarator,
} from "../ast.ts";

export type TemplateFactoryOptions = {
  dynamic?: boolean;
  fragment?: boolean;
};

export type TemplateFactoryRegistryOptions = {
  createIdentifier(hint: string): NodeOfType<"Identifier">;
  getTemplateHelper(): NodeOfType<"Identifier">;
  appendStatement(statement: Node): void;
};

/**
 * Owns compiler-generated template factories.
 *
 * A cache key identifies compatible markup + runtime semantics. Factory
 * initialization is emitted once at module scope and is annotated as pure;
 * invoking the returned factory is deliberately not annotated.
 */
export class TemplateFactoryRegistry {
  private readonly factories = new Map<string, NodeOfType<"Identifier">>();
  private readonly pureCalls = new WeakSet<object>();

  constructor(private readonly options: TemplateFactoryRegistryOptions) {}

  getOrCreate(
    cacheKey: string,
    markup: string,
    options: TemplateFactoryOptions = {},
  ): NodeOfType<"Identifier"> {
    const existing = this.factories.get(cacheKey);
    if (existing) return existing;

    const templateIdentifier = this.options.createIdentifier("tmpl");
    const args: Node[] = [stringLiteral(markup)];
    const factoryOptions: Node[] = [];

    if (options.dynamic) {
      factoryOptions.push(objectProperty(
        // Keep options explicit so the runtime doesn't need to guess whether
        // a template's hydration markers are represented in its markup.
        identifier("dynamic"),
        booleanLiteral(true),
      ));
    }

    if (options.fragment) {
      factoryOptions.push(objectProperty(
        identifier("fragment"),
        booleanLiteral(true),
      ));
    }

    if (factoryOptions.length > 0) args.push(objectExpression(factoryOptions));

    const factoryCall = callExpression(this.options.getTemplateHelper(), args);
    this.pureCalls.add(factoryCall);

    this.options.appendStatement(variableDeclaration("const", [
      variableDeclarator(cloneNode(templateIdentifier), factoryCall),
    ]));
    this.factories.set(cacheKey, templateIdentifier);

    return templateIdentifier;
  }

  isPureCall(node: unknown): boolean {
    return !!node && typeof node === "object" && this.pureCalls.has(node as object);
  }

  get size(): number {
    return this.factories.size;
  }
}
