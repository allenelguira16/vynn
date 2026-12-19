/** @jsxImportSource vynn */

import {
  $computed,
  $state,
  $store,
  createContext,
  isPending,
  lazy,
  resolve,
  type Computed,
  type ComputedOptions,
  type FC,
  type PropsWithChildren,
  type PropsWithRef,
  type RenderMode,
  type State,
  type Store,
  type StoreValue,
  type JSX,
} from "vynn";

export type PublicJsxElementContract = JSX.Element;

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends
    (<Value>() => Value extends Right ? 1 : 2)
    ? true
    : false;

type Assert<Value extends true> = Value;

const count = $state(1);
count.value = 2;
const countValue: number = count.value;
// @ts-expect-error State values retain their inferred value type.
count.value = "two";

const asyncState = $state(async (signal) => {
  signal.throwIfAborted();
  return { ready: true, attempts: 1 };
});
const ready: boolean = asyncState.value.ready;
const attempts: number = asyncState.value.attempts;

const doubled = $computed(() => count.value * 2);
const doubledValue: number = doubled.value;
const pendingComputed: boolean = isPending(doubled);
// @ts-expect-error Computed values are read-only.
doubled.value = 10;

const asyncComputed = $computed(async (signal) => {
  signal.throwIfAborted();
  return count.value * 3;
});
const asyncComputedValue: number = asyncComputed.value;

const options: ComputedOptions<number> = {
  equals(previous, next) {
    const before: number = previous;
    const after: number = next;
    return before === after;
  },
};
const configuredComputed = $computed(() => count.value, options);

const profile = $store({
  user: {
    name: "Ada",
    active: true,
  },
  scores: [10, 20],
  flags: new Map<string, { enabled: boolean }>([
    ["experimental", { enabled: true }],
  ]),
  tags: new Set(["typescript", "vynn"]),
});

profile.user.name = "Grace";
profile.scores.push(30);
profile.flags.get("experimental")!.enabled = false;
const profileName: string = profile.user.name;
const score: number = profile.scores[0]!;
const enabled: boolean = profile.flags.get("experimental")!.enabled;
const pendingObjectStore: boolean = isPending(profile);
const pendingNestedObjectStore: boolean = isPending(profile.user);
const pendingArrayStore: boolean = isPending(profile.scores);
// @ts-expect-error Store properties retain their value types.
profile.user.name = 123;
// @ts-expect-error A primitive cannot be used as the root store value.
$store(123);

const asyncStore = $store(async (signal) => {
  signal.throwIfAborted();
  return { total: 3, owner: { id: "vynn" } };
});
const total: number = asyncStore.total;
const ownerId: string = asyncStore.owner.id;
const pendingAsyncStore: boolean = isPending(asyncStore);

const storeValue: StoreValue<{ nested: { value: number } }> = {
  nested: { value: 1 },
};
const store: Store<{ nested: { value: number } }> = $store(storeValue);
store.nested.value = 2;

const pendingState: State<number> = $state(0);
const readonlyComputed: Computed<number> = $computed(() => pendingState.value);
const pending: boolean = isPending(pendingState);
const resolved: Promise<number> = resolve(pendingState);

type User = { id: number; name: string };
const [UserProvider, useUser] = createContext<User>();
const contextUser: User = useUser();
const provider = (
  <UserProvider value={{ id: 1, name: "Ada" }}>
    <span>{contextUser.name}</span>
  </UserProvider>
);

type CardProps = PropsWithChildren<{ title: string }>;
const Card: FC<CardProps> = (props) => (
  <article>
    <h2>{props.title}</h2>
    {props.children}
  </article>
);
const card = (
  <Card title="Reactive UI">
    <strong>Readable JSX</strong>
  </Card>
);

// @ts-expect-error FC props are required and checked.
const invalidCard = <Card title={42} />;

const refProps: PropsWithRef<{ label: string }> = {
  label: "input",
  ref(element) {
    const node: HTMLElement = element;
    void node;
  },
};

const markup = (
  <main id="application" aria-label="Vynn application" key="root">
    <button
      type="submit"
      onClick={(event) => {
        const button: HTMLButtonElement = event.currentTarget;
        button.disabled = true;
      }}
      onClickCapture={(event) => {
        const button: HTMLButtonElement = event.currentTarget;
        button.focus();
      }}
    >
      Save
    </button>
    <input
      type="checkbox"
      checked
      indeterminate
      value="enabled"
      onInput={(event) => {
        const input: HTMLInputElement = event.currentTarget;
        const inputValue: string = input.value;
        void inputValue;
      }}
    />
    <textarea value="hello" rows={3} />
    <select multiple value={["first", "second"]}>
      <option value="first" selected>
        First
      </option>
    </select>
    <img src="/vynn.png" alt="Vynn" />
    <svg viewBox="0 0 100 100">
      <circle cx={50} cy={50} r={20} strokeWidth={2} strokeLinecap="round" />
    </svg>
  </main>
);

// @ts-expect-error Native button types are a closed union.
const invalidButton = <button type="anchor" />;
// @ts-expect-error The image intrinsic element does not accept children.
const invalidImage = <img src="/vynn.png">Not allowed</img>;
// @ts-expect-error SVG strokeLinecap is restricted to supported values.
const invalidSvg = <svg><path strokeLinecap="diagonal" /></svg>;

type DetailProps = { id: number };
const LazyDetail = lazy(async () => ({
  default: (props: DetailProps) => <span>{props.id}</span>,
}));
const lazyDetail = <LazyDetail id={7} />;
// @ts-expect-error Lazy component props are inferred from its selected export.
const invalidLazyDetail = <LazyDetail id="seven" />;

const [ThemeProvider, useTheme] = createContext<"light" | "dark">();
const theme: "light" | "dark" = useTheme();
const themeProvider = <ThemeProvider value="dark">{theme}</ThemeProvider>;
// @ts-expect-error Provider values must match their context type.
const invalidThemeProvider = <ThemeProvider value="system">{theme}</ThemeProvider>;

const stringRenderMode: RenderMode = "string";
const streamRenderMode: RenderMode = "stream";
// @ts-expect-error Synchronous SSR is not a supported render mode.
const invalidSyncRenderMode: RenderMode = "sync";
// @ts-expect-error The output format, not execution style, names the string mode.
const invalidAsyncRenderMode: RenderMode = "async";

export type PublicStateInference = Assert<Equal<typeof count, State<number>>>;
export type PublicAsyncStateInference = Assert<
  Equal<typeof asyncState, State<{ ready: boolean; attempts: number }>>
>;
export type PublicComputedInference = Assert<Equal<typeof doubled, Computed<number>>>;
export type PublicStoreInference = Assert<
  Equal<typeof profile.user.name, string>
>;
export type PublicRefReadonlyContract = Assert<
  Equal<Computed<number>["value"], number>
>;

void [
  countValue,
  ready,
  attempts,
  doubledValue,
  pendingComputed,
  asyncComputedValue,
  configuredComputed,
  profileName,
  score,
  enabled,
  pendingObjectStore,
  pendingNestedObjectStore,
  pendingArrayStore,
  total,
  pendingAsyncStore,
  ownerId,
  store,
  readonlyComputed,
  pending,
  resolved,
  provider,
  card,
  invalidCard,
  refProps,
  markup,
  invalidButton,
  invalidImage,
  invalidSvg,
  lazyDetail,
  invalidLazyDetail,
  themeProvider,
  invalidThemeProvider,
  stringRenderMode,
  streamRenderMode,
  invalidSyncRenderMode,
  invalidAsyncRenderMode,
];
