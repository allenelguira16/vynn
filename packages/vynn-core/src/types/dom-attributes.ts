import {
  AriaAttributes,
  CoreAttributes,
  EventAttributes,
  HTMLGlobalAttributes,
  NullableProps,
} from "./common-attributes";
import { JSX } from "./jsx";

export type HTMLCrossOrigin = "" | "anonymous" | "use-credentials";

export type HTMLReferrerPolicy =
  | "no-referrer"
  | "no-referrer-when-downgrade"
  | "origin"
  | "origin-when-cross-origin"
  | "same-origin"
  | "strict-origin"
  | "strict-origin-when-cross-origin"
  | "unsafe-url";

export type HTMLFetchPriority = "auto" | "high" | "low";
export type HTMLLoading = "eager" | "lazy";
export type HTMLFormMethod = "dialog" | "get" | "post";
export type HTMLFormEncType =
  | "application/x-www-form-urlencoded"
  | "multipart/form-data"
  | "text/plain";

export type HTMLAttributes<T extends Element = Element> = NullableProps<
  CoreAttributes &
    HTMLGlobalAttributes &
    EventAttributes<T> &
    AriaAttributes & {
      children?: JSX.Element;
      ref?: ((element: T) => void) | T;
      /** Injects raw HTML without escaping. Sanitize untrusted input and do not combine this with children. */
      html?: string;
    }
>;

export type HTMLVoidAttributes<T extends Element = Element> = Omit<
  HTMLAttributes<T>,
  "children" | "html"
>;

export type HTMLAreaAttributes<T extends Element = HTMLAreaElement> = HTMLVoidAttributes<T> & {
  alt?: string;
  coords?: string;
  download?: boolean | string;
  href?: string;
  hreflang?: string;
  media?: string;
  ping?: string;
  referrerpolicy?: HTMLReferrerPolicy;
  rel?: string;
  shape?: "circle" | "default" | "poly" | "rect";
  target?: string;
};

export type HTMLAnchorAttributes<T extends Element = HTMLAnchorElement> = HTMLAttributes<T> & {
  download?: boolean | string;
  href?: string;
  hreflang?: string;
  media?: string;
  ping?: string;
  rel?: string;
  target?: string;
  type?: string;
  referrerpolicy?: HTMLReferrerPolicy;
};

export type HTMLBaseAttributes<T extends Element = HTMLBaseElement> = HTMLVoidAttributes<T> & {
  href?: string;
  target?: string;
};

export type HTMLBlockquoteAttributes<T extends Element = HTMLQuoteElement> = HTMLAttributes<T> & {
  cite?: string;
};

export type HTMLCanvasAttributes<T extends Element = HTMLCanvasElement> = HTMLAttributes<T> & {
  height?: number | string;
  width?: number | string;
};

export type HTMLColAttributes<T extends Element = HTMLTableColElement> = HTMLVoidAttributes<T> & {
  span?: number;
  /** @deprecated Use CSS width instead. */
  width?: number | string;
};

export type HTMLColgroupAttributes<T extends Element = HTMLTableColElement> = HTMLAttributes<T> & {
  span?: number;
  /** @deprecated Use CSS width instead. */
  width?: number | string;
};

export type HTMLImgAttributes<T extends Element = HTMLImageElement> = HTMLVoidAttributes<T> & {
  alt?: string;
  crossorigin?: HTMLCrossOrigin;
  decoding?: "async" | "auto" | "sync";
  fetchpriority?: HTMLFetchPriority;
  height?: number | string;
  ismap?: boolean;
  loading?: HTMLLoading;
  referrerpolicy?: HTMLReferrerPolicy;
  sizes?: string;
  src?: string;
  srcset?: string;
  usemap?: string;
  width?: number | string;
};

export type HTMLLabelAttributes<T extends Element = HTMLLabelElement> = HTMLAttributes<T> & {
  form?: string;
  for?: string;
};

export type HTMLAudioAttributes<T extends Element = HTMLAudioElement> = HTMLMediaAttributes<T>;

export type HTMLVideoAttributes<T extends Element = HTMLVideoElement> = HTMLMediaAttributes<T> & {
  height?: number | string;
  playsinline?: boolean;
  poster?: string;
  width?: number | string;
  disablepictureinpicture?: boolean;
};

export type HTMLMediaAttributes<T extends Element = HTMLMediaElement> = HTMLAttributes<T> & {
  autoplay?: boolean;
  controls?: boolean;
  controlslist?: string;
  crossorigin?: HTMLCrossOrigin;
  disableremoteplayback?: boolean;
  loop?: boolean;
  muted?: boolean;
  preload?: "none" | "metadata" | "auto" | "";
  src?: string;
};

export type HTMLIframeAttributes<T extends Element = HTMLIFrameElement> = HTMLAttributes<T> & {
  allow?: string;
  allowfullscreen?: boolean;
  credentialless?: boolean;
  fetchpriority?: HTMLFetchPriority;
  height?: number | string;
  loading?: HTMLLoading;
  name?: string;
  referrerpolicy?: HTMLReferrerPolicy;
  sandbox?: string;
  src?: string;
  srcdoc?: string;
  width?: number | string;
};

export type HTMLEmbedAttributes<T extends Element = HTMLEmbedElement> = HTMLVoidAttributes<T> & {
  height?: number | string;
  src?: string;
  type?: string;
  width?: number | string;
};

export type HTMLObjectAttributes<T extends Element = HTMLObjectElement> = HTMLAttributes<T> & {
  data?: string;
  form?: string;
  height?: number | string;
  name?: string;
  type?: string;
  usemap?: string;
  width?: number | string;
};

export type HTMLLinkAttributes<T extends Element = HTMLLinkElement> = HTMLVoidAttributes<T> & {
  as?: string;
  blocking?: "render";
  crossorigin?: HTMLCrossOrigin;
  disabled?: boolean;
  fetchpriority?: HTMLFetchPriority;
  href?: string;
  hreflang?: string;
  imagesizes?: string;
  imagesrcset?: string;
  integrity?: string;
  media?: string;
  referrerpolicy?: HTMLReferrerPolicy;
  rel?: string;
  sizes?: string;
  type?: string;
};

export type HTMLMetaAttributes<T extends Element = HTMLMetaElement> = HTMLVoidAttributes<T> & {
  charset?: string;
  content?: string;
  media?: string;
  "http-equiv"?: string;
  name?: string;
  property?: string;
};

export type HTMLScriptAttributes<T extends Element = HTMLScriptElement> = HTMLAttributes<T> & {
  async?: boolean;
  blocking?: "render";
  /** @deprecated HTML documents and scripts are required to use UTF-8. */
  charset?: string;
  crossorigin?: HTMLCrossOrigin;
  defer?: boolean;
  fetchpriority?: HTMLFetchPriority;
  integrity?: string;
  nomodule?: boolean;
  referrerpolicy?: HTMLReferrerPolicy;
  src?: string;
  type?: string;
};

export type HTMLStyleAttributes<T extends Element = HTMLStyleElement> = HTMLAttributes<T> & {
  blocking?: "render";
  media?: string;
  /** @deprecated CSS style elements do not need a type attribute. */
  type?: string;
};

export type HTMLInputAttributes<T extends Element = HTMLInputElement> = HTMLVoidAttributes<T> & {
  accept?: string;
  alpha?: boolean;
  alt?: string;
  autocomplete?: string;
  capture?: boolean | "user" | "environment";
  checked?: boolean;
  colorspace?: "limited-srgb" | "display-p3";
  indeterminate?: boolean;
  crossorigin?: HTMLCrossOrigin;
  disabled?: boolean;
  dirname?: string;
  form?: string;
  formaction?: string;
  formenctype?: HTMLFormEncType;
  formmethod?: HTMLFormMethod;
  formnovalidate?: boolean;
  formtarget?: string;
  height?: number | string;
  list?: string;
  max?: number | string;
  maxlength?: number;
  min?: number | string;
  minlength?: number;
  multiple?: boolean;
  name?: string;
  pattern?: string;
  placeholder?: string;
  popovertarget?: string;
  popovertargetaction?: "toggle" | "show" | "hide";
  readonly?: boolean;
  required?: boolean;
  size?: number;
  src?: string;
  step?: number | string;
  type?: string;
  value?: string | readonly string[] | number;
  width?: number | string;
};

export type HTMLTextAreaAttributes<T extends Element = HTMLTextAreaElement> = HTMLAttributes<T> & {
  autocomplete?: string;
  cols?: number;
  dirname?: string;
  disabled?: boolean;
  form?: string;
  maxlength?: number;
  minlength?: number;
  name?: string;
  placeholder?: string;
  readonly?: boolean;
  required?: boolean;
  rows?: number;
  wrap?: "hard" | "soft" | "off";
  value?: string | number;
};

export type HTMLButtonAttributes<T extends Element = HTMLButtonElement> = HTMLAttributes<T> & {
  command?:
    | "show-modal"
    | "close"
    | "request-close"
    | "show-popover"
    | "hide-popover"
    | "toggle-popover"
    | (string & {});
  commandfor?: string;
  disabled?: boolean;
  form?: string;
  formaction?: string;
  formenctype?: HTMLFormEncType;
  formmethod?: HTMLFormMethod;
  formnovalidate?: boolean;
  formtarget?: string;
  name?: string;
  popovertarget?: string;
  popovertargetaction?: "toggle" | "show" | "hide";
  type?: "submit" | "reset" | "button";
  value?: string | readonly string[] | number;
};

export type HTMLSelectAttributes<T extends Element = HTMLSelectElement> = HTMLAttributes<T> & {
  autocomplete?: string;
  disabled?: boolean;
  form?: string;
  multiple?: boolean;
  name?: string;
  required?: boolean;
  size?: number;
  value?: string | readonly string[] | number;
};

export type HTMLOptionAttributes<T extends Element = HTMLOptionElement> = HTMLAttributes<T> & {
  disabled?: boolean;
  label?: string;
  selected?: boolean;
  value?: string | number;
};

export type HTMLFormAttributes<T extends Element = HTMLFormElement> = HTMLAttributes<T> & {
  "accept-charset"?: string;
  action?: string;
  autocomplete?: string;
  enctype?: HTMLFormEncType;
  method?: HTMLFormMethod;
  name?: string;
  novalidate?: boolean;
  rel?: string;
  target?: string;
};

export type HTMLFieldsetAttributes<T extends Element = HTMLFieldSetElement> = HTMLAttributes<T> & {
  disabled?: boolean;
  form?: string;
  name?: string;
};

export type HTMLLegendAttributes<T extends Element = HTMLLegendElement> = HTMLAttributes<T>;

export type HTMLOptgroupAttributes<T extends Element = HTMLOptGroupElement> = HTMLAttributes<T> & {
  disabled?: boolean;
  label?: string;
};

export type HTMLOutputAttributes<T extends Element = HTMLOutputElement> = HTMLAttributes<T> & {
  for?: string;
  form?: string;
  name?: string;
};

export type HTMLParamAttributes<T extends Element = HTMLParamElement> = HTMLVoidAttributes<T> & {
  name?: string;
  value?: string;
};

export type HTMLProgressAttributes<T extends Element = HTMLProgressElement> = HTMLAttributes<T> & {
  max?: number;
  value?: number;
};

export type HTMLMeterAttributes<T extends Element = HTMLMeterElement> = HTMLAttributes<T> & {
  form?: string;
  high?: number;
  low?: number;
  max?: number;
  min?: number;
  optimum?: number;
  value?: number;
};

export type HTMLDetailsAttributes<T extends Element = HTMLDetailsElement> = HTMLAttributes<T> & {
  name?: string;
  open?: boolean;
};

export type HTMLDialogAttributes<T extends Element = HTMLDialogElement> = HTMLAttributes<T> & {
  closedby?: "any" | "closerequest" | "none";
  open?: boolean;
};

export type HTMLSummaryAttributes<T extends Element = HTMLElement> = HTMLAttributes<T>;

export type HTMLTableAttributes<T extends Element = HTMLTableElement> = HTMLAttributes<T> & {
  /** @deprecated Use CSS padding on table cells instead. */
  cellpadding?: number | string;
  /** @deprecated Use CSS border-spacing instead. */
  cellspacing?: number | string;
  /** @deprecated Describe tables using captions or other accessible text. */
  summary?: string;
};

export type HTMLTdAttributes<T extends Element = HTMLTableDataCellElement> = HTMLAttributes<T> & {
  colspan?: number;
  headers?: string;
  rowspan?: number;
  /** @deprecated Use CSS text-align instead. */
  align?: string;
};

export type HTMLThAttributes<T extends Element = HTMLTableHeaderCellElement> = HTMLAttributes<T> & {
  colspan?: number;
  headers?: string;
  rowspan?: number;
  scope?: "col" | "colgroup" | "row" | "rowgroup";
  abbr?: string;
  /** @deprecated Use CSS text-align instead. */
  align?: string;
};

export type HTMLTimeAttributes<T extends Element = HTMLTimeElement> = HTMLAttributes<T> & {
  datetime?: string;
};

export type HTMLTrackAttributes<T extends Element = HTMLTrackElement> = HTMLVoidAttributes<T> & {
  default?: boolean;
  kind?: "subtitles" | "captions" | "descriptions" | "chapters" | "metadata";
  label?: string;
  src?: string;
  srclang?: string;
};

export type HTMLSourceAttributes<T extends Element = HTMLSourceElement> = HTMLVoidAttributes<T> & {
  height?: number;
  media?: string;
  sizes?: string;
  src?: string;
  srcset?: string;
  type?: string;
  width?: number;
};

export type HTMLDataAttributes<T extends Element = HTMLDataElement> = HTMLAttributes<T> & {
  value?: string | number;
};

export type HTMLDelAttributes<T extends Element = HTMLModElement> = HTMLAttributes<T> & {
  cite?: string;
  datetime?: string;
};

export type HTMLInsAttributes<T extends Element = HTMLModElement> = HTMLAttributes<T> & {
  cite?: string;
  datetime?: string;
};

export type HTMLMapAttributes<T extends Element = HTMLMapElement> = HTMLAttributes<T> & {
  name?: string;
};

export type HTMLOListAttributes<T extends Element = HTMLOListElement> = HTMLAttributes<T> & {
  reversed?: boolean;
  start?: number;
  type?: "1" | "a" | "A" | "i" | "I";
};

export type HTMLListItemAttributes<T extends Element = HTMLLIElement> = HTMLAttributes<T> & {
  value?: number;
};

export type HTMLTemplateAttributes<T extends Element = HTMLTemplateElement> = HTMLAttributes<T> & {
  shadowrootclonable?: boolean;
  shadowrootdelegatesfocus?: boolean;
  shadowrootmode?: "open" | "closed";
  shadowrootcustomelementregistry?: boolean;
  shadowrootslotassignment?: "named" | "manual";
  shadowrootserializable?: boolean;
};

export type HTMLSlotAttributes<T extends Element = HTMLSlotElement> = HTMLAttributes<T> & {
  name?: string;
};

export type HTMLSelectedContentAttributes<T extends Element = HTMLElement> = HTMLVoidAttributes<T>;
