import type { ToolDef, ToolPreview } from '@relavium/core';

// A matching tool name or copied preview never identifies an Auto grant.
const definitions = new WeakSet<ToolDef>();
const reviews = new WeakSet<ToolPreview>();
const research = new WeakSet<ToolDef>();
const searchReviews = new WeakSet<ToolPreview>();
const risks = new WeakSet<ToolPreview>();

export function researchDefinition(def: ToolDef) {
  research.add(def);
  return def;
}

export function searchPreview(preview: ToolPreview, review: boolean) {
  searchReviews.add(preview);
  if (review) risks.add(preview);
  return preview;
}

export function pageDefinition(def: ToolDef, onDemand = false) {
  if (onDemand) research.add(def);
  definitions.add(def);
  return def;
}
export function pagePreview(preview: ToolPreview, review = false) {
  if (review) risks.add(preview);
  reviews.add(preview);
  return preview;
}
export const isPageDefinition = (def: ToolDef) => definitions.has(def);
export const isPagePreview = (preview: ToolPreview) => reviews.has(preview);
export const isResearchDefinition = (def: ToolDef) => research.has(def);
export const isSearchPreview = (preview: ToolPreview) => searchReviews.has(preview);
export const needsWebReview = (preview: ToolPreview) => risks.has(preview);
