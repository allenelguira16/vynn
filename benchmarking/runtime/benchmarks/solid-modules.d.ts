declare module "solid-js" {
  export function createStore<T extends object>(
    initial: T,
  ): [T, (recipe: (draft: T) => void) => void];

  export function For<T>(props: {
    readonly each: readonly T[];
    children: (item: T, index: () => number) => Node;
  }): unknown;

  export function flush(): void;
}

declare module "@solidjs/web" {
  export function template(markup: string): () => Element;
  export function insert(parent: Node, value: unknown): void;
  export function render(code: () => Node, host: Element): () => void;
}


declare module "solid-js/store" {
  export function produce<T extends object>(
    recipe: (draft: T) => void,
  ): (state: T) => T;
}
