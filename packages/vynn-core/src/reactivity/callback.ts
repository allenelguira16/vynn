const generatorFunctionTags = new Set([
  "[object GeneratorFunction]",
  "[object AsyncGeneratorFunction]",
]);

export function assertSupportedCallback(
  callback: unknown,
  primitive: string,
): void {
  if (
    typeof callback !== "function" ||
    !generatorFunctionTags.has(Object.prototype.toString.call(callback))
  ) {
    return;
  }

  throw new TypeError(
    `[vynn]: ${primitive}() does not support generator functions. Return a Promise instead.`,
  );
}
