export { analyzeModule, type ModuleAnalysis } from "./analyze.ts";
export {
  parseVynnModule,
  type ParseOptions,
  type ParsedComment,
  type ParsedModule,
} from "./parse.ts";
export { deduplicateTemplateIR, optimizeTemplateIR } from "./optimize.ts";
export type {
  TemplateAttributeIR,
  TemplateBindingIR,
  TemplateComponentIR,
  TemplateElementIR,
  TemplateExpressionIR,
  TemplateFragmentIR,
  TemplateIR,
  TemplateNodeIR,
  TemplateRootIR,
  TemplateTextIR,
} from "./template-ir.ts";
export { printVynnModule, type PrintOptions, type PrintedModule } from "./print.ts";

export {
  transformVynnOxc,
  transformVynnOxcWithMap,
} from "./transform.ts";
export type {
  VynnCompilerOptions,
  VynnSourceMap,
  VynnTransformResult,
} from "./transform.ts";

export { buildTemplateIR } from "./template-builder.ts";
export { serializeStaticTemplateIR } from "./template-serialize.ts";

export { TemplateFactoryRegistry } from "./template-factory.ts";
export type {
  TemplateFactoryOptions,
  TemplateFactoryRegistryOptions,
} from "./template-factory.ts";
