import type { JSX } from "../../src/types/jsx";

export const nativeInputAttributes: JSX.IntrinsicElements["input"] = {
  accept: "image/*",
  autocomplete: "email",
  autofocus: true,
  formaction: "/upload",
  formmethod: "post",
  maxlength: 200,
  readonly: true,
  "data-testid": "email-input",
  "aria-invalid": "true",
  src: null,
  onInput(event) {
    const input: HTMLInputElement = event.currentTarget;
    const inputType: string = event.inputType;
    void input;
    void inputType;
  },
  onInputCapture(event) {
    const input: HTMLInputElement = event.currentTarget;
    void input;
  },
  onBeforeInput(event) {
    const input: HTMLInputElement = event.currentTarget;
    void input;
  },
  onCopy(event) {
    const clipboard = event.clipboardData;
    void clipboard;
  },
};

export const nativeImageAttributes: JSX.IntrinsicElements["img"] = {
  alt: "Responsive image",
  src: "small.png",
  srcset: "small.png 1x, large.png 2x",
};

export const nativeColorInputAttributes: JSX.IntrinsicElements["input"] = {
  type: "color",
  alpha: true,
  colorspace: "display-p3",
};

export const nativeInputPopoverAttributes: JSX.IntrinsicElements["input"] = {
  type: "button",
  popovertarget: "menu",
  popovertargetaction: "hide",
};

export const nativeQuoteAttributes: JSX.IntrinsicElements["q"] = {
  cite: "https://example.com/source",
};

export const nativeButtonAttributes: JSX.IntrinsicElements["button"] = {
  formaction: "/save",
  formmethod: "post",
  formnovalidate: true,
  popovertarget: "menu",
  command: "show-modal",
  popover: "manual",
  onClick(event) {
    const button: HTMLButtonElement = event.currentTarget;
    void button;
  },
};

export const nativeGlobalAttributes: JSX.IntrinsicElements["div"] = {
  accesskey: "k",
  anchor: "heading",
  autocorrect: "off",
  contenteditable: "plaintext-only",
  containertiming: "hero",
  elementtiming: "hero-text",
  containertimingignore: true,
  customelementregistry: true,
  enterkeyhint: "done",
  headingoffset: 1,
  headingreset: true,
  inputmode: "text",
  tabindex: 0,
  virtualkeyboardpolicy: "manual",
  writingsuggestions: "",
  spellcheck: "",
  "aria-label": "Editable region",
  "aria-disabled": "true",
  "data-state": "active",
  "data-count": 3,
};

export const nativeEnumeratedGlobalAttributeValues: JSX.IntrinsicElements["div"] = {
  writingsuggestions: "false",
  spellcheck: "false",
  autocorrect: "off",
};


export const nativeTemplateAttributes: JSX.IntrinsicElements["template"] = {
  shadowrootmode: "open",
  shadowrootclonable: true,
  shadowrootcustomelementregistry: true,
  shadowrootdelegatesfocus: true,
  shadowrootslotassignment: "manual",
  shadowrootserializable: true,
};

export const nativePointerEvents: JSX.IntrinsicElements["div"] = {
  onPointerRawUpdate(event) {
    const target: HTMLDivElement = event.currentTarget;
    const pointerType: string = event.pointerType;
    void target;
    void pointerType;
  },
  onScrollSnapChange(event) {
    const target: HTMLDivElement = event.currentTarget;
    const eventType: string = event.type;
    void target;
    void eventType;
  },
  onContentVisibilityAutoStateChange(event) {
    const target: HTMLDivElement = event.currentTarget;
    const eventType: string = event.type;
    void target;
    void eventType;
  },
  onSlotChange(event) {
    const target: HTMLDivElement = event.currentTarget;
    void target;
  },
  onPointerDown(event) {
    const target: HTMLDivElement = event.currentTarget;
    const pointerType: string = event.pointerType;
    void target;
    void pointerType;
  },
  onDragStart(event) {
    const target: HTMLDivElement = event.currentTarget;
    const transfer = event.dataTransfer;
    void target;
    void transfer;
  },
  onFocusIn(event) {
    const target: HTMLDivElement = event.currentTarget;
    void target;
  },
};

export const nativeMediaEvents: JSX.IntrinsicElements["video"] = {
  onCanPlay(event) {
    const video: HTMLVideoElement = event.currentTarget;
    const duration: number = video.duration;
    void duration;
  },
  onEncrypted(event) {
    const video: HTMLVideoElement = event.currentTarget;
    const initDataType: string = event.initDataType;
    void video;
    void initDataType;
  },
  onScrollEnd(event) {
    const video: HTMLVideoElement = event.currentTarget;
    void video;
  },
};

export const nativeDisclosureEvents: JSX.IntrinsicElements["details"] = {
  onToggle(event) {
    const details: HTMLDetailsElement = event.currentTarget;
    const state: string = event.newState;
    void details;
    void state;
  },
  onCommand(event) {
    const details: HTMLDetailsElement = event.currentTarget;
    void details;
  },
};

// React-style DOM property aliases are intentionally not part of Vynn's HTML
// attribute surface. Event props are the exception and remain camel-cased.

export const nullableNativeAttributes: JSX.IntrinsicElements["div"] = {
  class: null,
  title: null,
  "data-state": null,
  ref: null,
};

export const nullableEventAttributes: JSX.IntrinsicElements["button"] = {
  onClick: null,
  onClickCapture: null,
};

export const invalidNullableKey: JSX.IntrinsicElements["div"] = {
  // @ts-expect-error JSX keys are identifiers, not nullable DOM attributes.
  key: null,
};

export const invalidReactStyleAttribute: JSX.IntrinsicElements["input"] = {
  // @ts-expect-error Use the HTML attribute spelling: autocomplete.
  autoComplete: "email",
};

export const invalidUnprefixedDataAttribute: JSX.IntrinsicElements["div"] = {
  // @ts-expect-error Unknown data attributes must use the data-* namespace.
  testId: "example",
};

export const invalidVoidElementChildren: JSX.IntrinsicElements["input"] = {
  // @ts-expect-error HTML void elements do not accept children.
  children: "not valid",
};

export const invalidHtmlOnlyAttributeOnSvg: JSX.IntrinsicElements["svg"] = {
  // @ts-expect-error contenteditable is an HTML global attribute, not an SVG attribute.
  contenteditable: true,
};
