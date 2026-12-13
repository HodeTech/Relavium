import {
  CatalogBundleV1Schema,
  CatalogRevocationsSchema,
  exportCatalogBundleV1Schema,
} from '@relavium/shared/signed-catalog';

/** Entry point for the standalone publisher contract artifact. */
export const describeCatalogV1 = exportCatalogBundleV1Schema;

export function validateCatalogV1(payload: unknown): boolean {
  return CatalogBundleV1Schema.safeParse(payload).success;
}

export function validateCatalogRevocations(payload: unknown): boolean {
  return CatalogRevocationsSchema.safeParse(payload).success;
}
