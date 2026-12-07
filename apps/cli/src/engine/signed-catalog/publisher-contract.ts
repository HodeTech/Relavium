import {
  CatalogBundleV1Schema,
  exportCatalogBundleV1Schema,
} from '@relavium/shared/signed-catalog';

/** Entry point for the standalone publisher contract artifact. */
export const describeCatalogV1 = exportCatalogBundleV1Schema;

export function validateCatalogV1(payload: unknown): boolean {
  return CatalogBundleV1Schema.safeParse(payload).success;
}
