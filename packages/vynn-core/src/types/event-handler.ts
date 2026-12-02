export type EventHandler<E extends Event, T extends Element = Element> = (
  event: E & { currentTarget: T },
) => void;

export type MouseEventHandler<T extends Element = Element> = EventHandler<MouseEvent, T>;
export type KeyboardEventHandler<T extends Element = Element> = EventHandler<KeyboardEvent, T>;
export type FocusEventHandler<T extends Element = Element> = EventHandler<FocusEvent, T>;
export type InputEventHandler<T extends Element = Element> = EventHandler<InputEvent, T>;
export type SubmitEventHandler<T extends Element = Element> = EventHandler<SubmitEvent, T>;
export type UIEventHandler<T extends Element = Element> = EventHandler<UIEvent, T>;
export type ErrorEventHandler<T extends Element = Element> = EventHandler<ErrorEvent, T>;
export type MediaEncryptedEventHandler<T extends Element = Element> = EventHandler<MediaEncryptedEvent, T>;
export type ProgressEventHandler<T extends Element = Element> = EventHandler<ProgressEvent, T>;
export type SecurityPolicyViolationEventHandler<T extends Element = Element> = EventHandler<SecurityPolicyViolationEvent, T>;
export type WheelEventHandler<T extends Element = Element> = EventHandler<WheelEvent, T>;
export type AnimationEventHandler<T extends Element = Element> = EventHandler<AnimationEvent, T>;
export type TransitionEventHandler<T extends Element = Element> = EventHandler<TransitionEvent, T>;

export type ClipboardEventHandler<T extends Element = Element> = EventHandler<ClipboardEvent, T>;
export type CompositionEventHandler<T extends Element = Element> = EventHandler<CompositionEvent, T>;
export type DragEventHandler<T extends Element = Element> = EventHandler<DragEvent, T>;
export type PointerEventHandler<T extends Element = Element> = EventHandler<PointerEvent, T>;
export type TouchEventHandler<T extends Element = Element> = EventHandler<TouchEvent, T>;
export type ToggleEventHandler<T extends Element = Element> = EventHandler<ToggleEvent, T>;
