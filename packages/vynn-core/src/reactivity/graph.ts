/**
 * The active reactive graph.
 *
 * The Solid-inspired linked signal graph now owns dependency tracking and
 * scheduling. Keep this compatibility entry point so the public primitives
 * and internal runtime modules do not need import-path changes.
 */
export * from "./signal-graph";
