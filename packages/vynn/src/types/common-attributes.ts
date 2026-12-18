import type {
  AnimationEventHandler,
  ClipboardEventHandler,
  CompositionEventHandler,
  DragEventHandler,
  EventHandler,
  FocusEventHandler,
  InputEventHandler,
  KeyboardEventHandler,
  MediaEncryptedEventHandler,
  MouseEventHandler,
  PointerEventHandler,
  SecurityPolicyViolationEventHandler,
  SubmitEventHandler,
  ToggleEventHandler,
  TouchEventHandler,
  TransitionEventHandler,
  UIEventHandler,
  WheelEventHandler,
} from "./event-handler";

/** Boolean HTML/ARIA values may be passed as booleans or string literals. */
export type Booleanish = boolean | "true" | "false";

/**
 * Attributes shared by HTML and SVG elements.
 *
 * Keep HTML-only global attributes in HTMLGlobalAttributes so that SVG
 * elements don't accidentally accept attributes that only apply to HTML.
 */
export type CoreAttributes = {
  id?: string;
  class?: string;
  style?: string | Partial<CSSStyleDeclaration>;
  title?: string;
  lang?: string;
  role?: string;
  slot?: string;
  part?: string;
  tabindex?: number;

  /** Custom data attributes are supported by HTML and SVG elements. */
  [attribute: `data-${string}`]: string | number | boolean | undefined;
};

/** Global attributes specific to HTML elements. */
export type HTMLGlobalAttributes = {
  accesskey?: string;
  anchor?: string;
  autocapitalize?: "off" | "none" | "on" | "sentences" | "words" | "characters";
  autocorrect?: "on" | "off" | "";
  autofocus?: boolean;
  contenteditable?: boolean | "true" | "false" | "plaintext-only" | "";
  containertiming?: string;
  elementtiming?: string;
  containertimingignore?: boolean;
  customelementregistry?: boolean;
  dir?: "ltr" | "rtl" | "auto";
  draggable?: Booleanish;
  enterkeyhint?: "enter" | "done" | "go" | "next" | "previous" | "search" | "send";
  exportparts?: string;
  headingoffset?: number;
  headingreset?: boolean;
  hidden?: boolean | "until-found" | "";
  inert?: boolean;
  inputmode?: "none" | "text" | "tel" | "url" | "email" | "numeric" | "decimal" | "search";
  is?: string;
  itemscope?: boolean;
  itemid?: string;
  itemprop?: string;
  itemref?: string;
  itemtype?: string;
  nonce?: string;
  popover?: "auto" | "manual" | "hint" | "";
  spellcheck?: Booleanish | "";
  translate?: "yes" | "no" | "";
  "xml:base"?: string;
  "xml:lang"?: string;
  virtualkeyboardpolicy?: "auto" | "manual" | "";
  writingsuggestions?: Booleanish | "";
};

type BaseEventAttributes<T extends Element = Element> = {
  // Clipboard events
  onCopy?: ClipboardEventHandler<T>;
  onCut?: ClipboardEventHandler<T>;
  onPaste?: ClipboardEventHandler<T>;

  // Composition events
  onCompositionEnd?: CompositionEventHandler<T>;
  onCompositionStart?: CompositionEventHandler<T>;
  onCompositionUpdate?: CompositionEventHandler<T>;

  // Focus events
  onFocus?: FocusEventHandler<T>;
  onBlur?: FocusEventHandler<T>;
  onFocusIn?: FocusEventHandler<T>;
  onFocusOut?: FocusEventHandler<T>;

  // Form events
  onBeforeInput?: InputEventHandler<T>;
  onInput?: InputEventHandler<T>;
  onChange?: EventHandler<Event, T>;
  onSubmit?: SubmitEventHandler<T>;
  onReset?: EventHandler<Event, T>;
  onInvalid?: EventHandler<Event, T>;
  onFormData?: EventHandler<FormDataEvent, T>;

  // Image and media events
  onLoad?: EventHandler<Event, T>;
  onError?: EventHandler<Event, T>;
  onAbort?: EventHandler<Event, T>;
  onCanPlay?: EventHandler<Event, T>;
  onCanPlayThrough?: EventHandler<Event, T>;
  onCueChange?: EventHandler<Event, T>;
  onDurationChange?: EventHandler<Event, T>;
  onEmptied?: EventHandler<Event, T>;
  onEncrypted?: MediaEncryptedEventHandler<T>;
  onEnded?: EventHandler<Event, T>;
  onLoadedData?: EventHandler<Event, T>;
  onLoadedMetadata?: EventHandler<Event, T>;
  onLoadStart?: EventHandler<Event, T>;
  onPause?: EventHandler<Event, T>;
  onPlay?: EventHandler<Event, T>;
  onPlaying?: EventHandler<Event, T>;
  onProgress?: EventHandler<Event, T>;
  onRateChange?: EventHandler<Event, T>;
  onSeeked?: EventHandler<Event, T>;
  onSeeking?: EventHandler<Event, T>;
  onStalled?: EventHandler<Event, T>;
  onSuspend?: EventHandler<Event, T>;
  onTimeUpdate?: EventHandler<Event, T>;
  onVolumeChange?: EventHandler<Event, T>;
  onWaiting?: EventHandler<Event, T>;

  // Popover and disclosure events
  onBeforeToggle?: ToggleEventHandler<T>;
  onToggle?: ToggleEventHandler<T>;

  // Keyboard events
  onKeyDown?: KeyboardEventHandler<T>;
  onKeyUp?: KeyboardEventHandler<T>;
  onKeyPress?: KeyboardEventHandler<T>;

  // Mouse and drag events
  onAuxClick?: MouseEventHandler<T>;
  onClick?: MouseEventHandler<T>;
  onDoubleClick?: MouseEventHandler<T>;
  onContextMenu?: MouseEventHandler<T>;
  onMouseDown?: MouseEventHandler<T>;
  onMouseEnter?: MouseEventHandler<T>;
  onMouseLeave?: MouseEventHandler<T>;
  onMouseMove?: MouseEventHandler<T>;
  onMouseOut?: MouseEventHandler<T>;
  onMouseOver?: MouseEventHandler<T>;
  onMouseUp?: MouseEventHandler<T>;
  onDrag?: DragEventHandler<T>;
  onDragEnd?: DragEventHandler<T>;
  onDragEnter?: DragEventHandler<T>;
  onDragExit?: EventHandler<Event, T>;
  onDragLeave?: DragEventHandler<T>;
  onDragOver?: DragEventHandler<T>;
  onDragStart?: DragEventHandler<T>;
  onDrop?: DragEventHandler<T>;

  // Selection events
  onSelect?: EventHandler<Event, T>;
  onSelectionChange?: EventHandler<Event, T>;
  onSelectStart?: EventHandler<Event, T>;

  // Touch events
  onTouchCancel?: TouchEventHandler<T>;
  onTouchEnd?: TouchEventHandler<T>;
  onTouchMove?: TouchEventHandler<T>;
  onTouchStart?: TouchEventHandler<T>;

  // Pointer events
  onGotPointerCapture?: PointerEventHandler<T>;
  onLostPointerCapture?: PointerEventHandler<T>;
  onPointerCancel?: PointerEventHandler<T>;
  onPointerDown?: PointerEventHandler<T>;
  onPointerEnter?: PointerEventHandler<T>;
  onPointerLeave?: PointerEventHandler<T>;
  onPointerMove?: PointerEventHandler<T>;
  onPointerOut?: PointerEventHandler<T>;
  onPointerOver?: PointerEventHandler<T>;
  onPointerUp?: PointerEventHandler<T>;

  // UI and wheel events
  onScroll?: EventHandler<Event, T>;
  onScrollEnd?: EventHandler<Event, T>;
  onResize?: UIEventHandler<T>;
  onWheel?: WheelEventHandler<T>;

  // Animation and transition events
  onAnimationStart?: AnimationEventHandler<T>;
  onAnimationEnd?: AnimationEventHandler<T>;
  onAnimationIteration?: AnimationEventHandler<T>;
  onAnimationCancel?: AnimationEventHandler<T>;
  onTransitionStart?: TransitionEventHandler<T>;
  onTransitionRun?: TransitionEventHandler<T>;
  onTransitionEnd?: TransitionEventHandler<T>;
  onTransitionCancel?: TransitionEventHandler<T>;

  // Additional element events
  onSlotChange?: EventHandler<Event, T>;
  onPointerRawUpdate?: PointerEventHandler<T>;
  onScrollSnapChange?: EventHandler<Event, T>;
  onScrollSnapChanging?: EventHandler<Event, T>;
  onCommand?: EventHandler<Event, T>;
  onContentVisibilityAutoStateChange?: EventHandler<Event, T>;
  onContextLost?: EventHandler<Event, T>;
  onContextRestored?: EventHandler<Event, T>;
  onSecurityPolicyViolation?: SecurityPolicyViolationEventHandler<T>;

  // Additional HTML element events
  onBeforeMatch?: EventHandler<Event, T>;
  onCancel?: EventHandler<Event, T>;
  onClose?: EventHandler<Event, T>;
  onFullscreenChange?: EventHandler<Event, T>;
  onFullscreenError?: EventHandler<Event, T>;
};

export type EventAttributes<T extends Element = Element> = BaseEventAttributes<T> & {
  [
    K in keyof BaseEventAttributes<T> as K extends `on${infer Name}`
      ? `on${Name}Capture`
      : never
  ]?: BaseEventAttributes<T>[K];
};

export type AriaAttributes = {
  "aria-activedescendant"?: string;
  "aria-atomic"?: Booleanish;
  "aria-autocomplete"?: "inline" | "list" | "both" | "none";
  "aria-braillelabel"?: string;
  "aria-brailleroledescription"?: string;
  "aria-busy"?: Booleanish;
  "aria-checked"?: Booleanish | "mixed";
  "aria-colcount"?: number;
  "aria-colindex"?: number;
  "aria-colindextext"?: string;
  "aria-colspan"?: number;
  "aria-controls"?: string;
  "aria-current"?: Booleanish | "page" | "step" | "location" | "date" | "time";
  "aria-describedby"?: string;
  "aria-description"?: string;
  "aria-details"?: string;
  "aria-disabled"?: Booleanish;
  "aria-dropeffect"?: "copy" | "execute" | "link" | "move" | "none" | "popup";
  "aria-errormessage"?: string;
  "aria-expanded"?: Booleanish;
  "aria-flowto"?: string;
  "aria-grabbed"?: Booleanish;
  "aria-haspopup"?: Booleanish | "dialog" | "menu" | "listbox" | "tree" | "grid";
  "aria-hidden"?: Booleanish;
  "aria-invalid"?: Booleanish | "grammar" | "spelling";
  "aria-keyshortcuts"?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-level"?: number;
  "aria-live"?: "off" | "polite" | "assertive";
  "aria-modal"?: Booleanish;
  "aria-multiline"?: Booleanish;
  "aria-multiselectable"?: Booleanish;
  "aria-orientation"?: "horizontal" | "vertical";
  "aria-owns"?: string;
  "aria-placeholder"?: string;
  "aria-posinset"?: number;
  "aria-pressed"?: Booleanish | "mixed";
  "aria-readonly"?: Booleanish;
  "aria-relevant"?: string;
  "aria-required"?: Booleanish;
  "aria-roledescription"?: string;
  "aria-rowcount"?: number;
  "aria-rowindex"?: number;
  "aria-rowindextext"?: string;
  "aria-rowspan"?: number;
  "aria-selected"?: Booleanish;
  "aria-setsize"?: number;
  "aria-sort"?: "none" | "ascending" | "descending" | "other";
  "aria-valuemax"?: number;
  "aria-valuemin"?: number;
  "aria-valuenow"?: number;
  "aria-valuetext"?: string;
};

/** Allows null to remove a dynamic attribute or event handler. */
export type NullableProps<T> = {
  [K in keyof T]: K extends "key" ? T[K] : T[K] | null;
};
