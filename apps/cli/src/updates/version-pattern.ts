// Keep the early writer bootstrap independent of the release verifier and Zod.
export const stableVersionPattern = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/u;
