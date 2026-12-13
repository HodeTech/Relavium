import type { ToolDef, ToolPreview } from '@relavium/core';

// A matching tool name or copied preview never identifies an Auto grant.
const definitions = new WeakSet<ToolDef>();
const reviews = new WeakSet<ToolPreview>();
export function pageDefinition(def: ToolDef) {
  definitions.add(def);
  return def;
}
export function pagePreview(preview: ToolPreview) {
  reviews.add(preview);
  return preview;
}
export const isPageDefinition = (def: ToolDef) => definitions.has(def);
export const isPagePreview = (preview: ToolPreview) => reviews.has(preview);
