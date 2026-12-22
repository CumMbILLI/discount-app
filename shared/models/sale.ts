/**
 * Sale Manager: bulk price sales started from the product list.
 *
 * Data model (declared in shopify.app.toml):
 * - `$app:sale` metaobject: title, discount (%), ends_at, products.
 * - Product `$app.sale`: reference to the sale the product is in. The theme
 *   block reads it to show the badge and countdown.
 * - Product `$app.sale_original_prices`: JSON map of variant ID to the price
 *   and compare-at price before the sale, so ending it restores them exactly.
 */

const API_URL = "shopify:admin/api/2026-07/graphql.json";
const MAX_VARIANTS = 250;
const MAX_ATTEMPTS = 4;

export const MIN_DISCOUNT = 1;
export const MAX_DISCOUNT = 90;

export interface VariantPrice {
  price: string;
  compareAtPrice: string | null;
}

export type OriginalPrices = Record<string, VariantPrice>;

export interface VariantRow extends VariantPrice {
  id: string;
}

export interface SaleProduct {
  id: string;
  title: string;
  variantsCount: number;
  /** ID of the `$app:sale` metaobject the product is in, if any. */
  saleId: string | null;
}

interface ProductPrices {
  variants: VariantRow[];
  originalPrices: OriginalPrices | null;
}

export interface SaleInput {
  title: string;
  discount: number;
  /** ISO 8601 date-time, or null for a sale without an end date. */
  endsAt: string | null;
}

export interface Sale extends SaleInput {
  id: string;
  productIds: string[];
}

export interface SaleProductRow {
  id: string;
  title: string;
  status: string;
  imageUrl: string | null;
  imageAlt: string;
  currencyCode: string;
  minPrice: string;
  maxPrice: string;
  /** Highest compare-at price, shown as the "was" price. */
  compareAtPrice: string | null;
}

export interface PageInfo {
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  startCursor: string | null;
  endCursor: string | null;
}

export type PageRequest = { after?: string | null; before?: string | null };

export interface Failure {
  title: string;
  message: string;
}

export interface RunResult {
  done: number;
  failures: Failure[];
}

export type Progress = (done: number, total: number) => void;

// ---------------------------------------------------------------------------
// Money. Admin API prices are decimal strings ("19.99"). Doing the math in
// minor units (cents) avoids floating point errors such as 19.99 * 0.8.
// ---------------------------------------------------------------------------

/** Decimal places of a currency: 2 for USD, 0 for JPY, 3 for KWD. */
export function currencyDigits(currencyCode: string): number {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency: currencyCode })
        .resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

export function toMinor(amount: string, digits: number): number {
  const [whole, fraction = ""] = amount.trim().split(".");
  const padded = (fraction + "0".repeat(digits)).slice(0, digits);
  const sign = whole.startsWith("-") ? -1 : 1;
  return sign * (Math.abs(Number(whole)) * 10 ** digits + Number(padded || 0));
}

export function fromMinor(minor: number, digits: number): string {
  if (digits === 0) return String(minor);
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 10 ** digits);
  const fraction = String(abs % 10 ** digits).padStart(digits, "0");
  return `${minor < 0 ? "-" : ""}${whole}.${fraction}`;
}

/**
 * The sale price is always based on the current price. The compare-at price
 * keeps the higher "was" price: the merchant's own compare-at price when it
 * is above the current price, otherwise the current price.
 */
export function planVariant(
  variant: VariantRow,
  discount: number,
  digits: number,
): VariantRow {
  const price = toMinor(variant.price, digits);
  const compareAt = variant.compareAtPrice
    ? toMinor(variant.compareAtPrice, digits)
    : 0;
  const salePrice = Math.round((price * (100 - discount)) / 100);

  return {
    id: variant.id,
    price: fromMinor(salePrice, digits),
    compareAtPrice: fromMinor(Math.max(compareAt, price), digits),
  };
}

// ---------------------------------------------------------------------------
// Admin GraphQL
// ---------------------------------------------------------------------------

interface GraphQLResponse<T> {
  data?: T;
  errors?: { message: string; extensions?: { code?: string } }[];
}

interface UserError {
  field?: string[] | null;
  message: string;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Bulk changes hit the API rate limit quickly. A throttled request is retried
 * with a growing delay instead of failing the whole sale.
 */
async function graphql<T>(
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({ query, variables }),
    });
    const json = (await response.json()) as GraphQLResponse<T>;
    const throttled = json.errors?.some(
      (error) => error.extensions?.code === "THROTTLED",
    );

    if (throttled && attempt < MAX_ATTEMPTS) {
      await wait(1000 * attempt);
      continue;
    }
    if (json.errors?.length) throw new Error(json.errors[0].message);
    if (!json.data) throw new Error(`Request failed (${response.status})`);
    return json.data;
  }
}

function assertNoUserErrors(userErrors: UserError[] | undefined) {
  if (userErrors?.length) throw new Error(userErrors[0].message);
}

interface ProductNode {
  id: string;
  title: string;
  variantsCount: { count: number } | null;
  sale: { value: string } | null;
}

/**
 * Loads the selection cheaply (no variants). A query may cost at most 1000
 * points, and `variants(first: 250)` alone costs about 250 per product, so
 * variants are loaded per product right before it's changed.
 */
export async function loadProducts(
  ids: string[],
): Promise<{ products: SaleProduct[]; currencyCode: string }> {
  const products: SaleProduct[] = [];
  let currencyCode = "USD";

  for (let start = 0; start < ids.length; start += 50) {
    const data = await graphql<{
      shop: { currencyCode: string };
      nodes: (ProductNode | null)[];
    }>(
      `#graphql
      query SaleProducts($ids: [ID!]!) {
        shop { currencyCode }
        nodes(ids: $ids) {
          ... on Product {
            id
            title
            variantsCount { count }
            sale: metafield(key: "sale") { value }
          }
        }
      }`,
      { ids: ids.slice(start, start + 50) },
    );

    currencyCode = data.shop.currencyCode;
    for (const node of data.nodes) {
      if (!node?.id) continue;
      products.push({
        id: node.id,
        title: node.title,
        variantsCount: node.variantsCount?.count ?? 0,
        saleId: node.sale?.value ?? null,
      });
    }
  }

  return { products, currencyCode };
}

async function loadPrices(productId: string): Promise<ProductPrices> {
  const data = await graphql<{
    product: {
      variants: { pageInfo: { hasNextPage: boolean }; nodes: VariantRow[] };
      originalPrices: { jsonValue: OriginalPrices } | null;
    } | null;
  }>(
    `#graphql
    query SaleProductPrices($id: ID!) {
      product(id: $id) {
        variants(first: ${MAX_VARIANTS}) {
          pageInfo { hasNextPage }
          nodes { id price compareAtPrice }
        }
        originalPrices: metafield(key: "sale_original_prices") { jsonValue }
      }
    }`,
    { id: productId },
  );

  if (!data.product) throw new Error("Product not found");
  if (data.product.variants.pageInfo.hasNextPage) {
    throw new Error(`More than ${MAX_VARIANTS} variants aren't supported`);
  }
  return {
    variants: data.product.variants.nodes,
    originalPrices: data.product.originalPrices?.jsonValue ?? null,
  };
}

async function setPrices(productId: string, variants: VariantRow[]) {
  const data = await graphql<{
    productVariantsBulkUpdate: { userErrors: UserError[] };
  }>(
    `#graphql
    mutation SetSalePrices($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        userErrors { field message }
      }
    }`,
    { productId, variants },
  );
  assertNoUserErrors(data.productVariantsBulkUpdate.userErrors);
}

async function markProduct(
  productId: string,
  saleId: string,
  originalPrices: OriginalPrices,
) {
  const data = await graphql<{ metafieldsSet: { userErrors: UserError[] } }>(
    `#graphql
    mutation MarkSaleProduct($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        userErrors { field message }
      }
    }`,
    {
      metafields: [
        {
          ownerId: productId,
          key: "sale_original_prices",
          type: "json",
          value: JSON.stringify(originalPrices),
        },
        {
          ownerId: productId,
          key: "sale",
          type: "metaobject_reference",
          value: saleId,
        },
      ],
    },
  );
  assertNoUserErrors(data.metafieldsSet.userErrors);
}

async function unmarkProduct(productId: string) {
  const data = await graphql<{ metafieldsDelete: { userErrors: UserError[] } }>(
    `#graphql
    mutation UnmarkSaleProduct($metafields: [MetafieldIdentifierInput!]!) {
      metafieldsDelete(metafields: $metafields) {
        userErrors { field message }
      }
    }`,
    {
      metafields: ["sale", "sale_original_prices"].map((key) => ({
        ownerId: productId,
        namespace: "$app",
        key,
      })),
    },
  );
  assertNoUserErrors(data.metafieldsDelete.userErrors);
}

async function setSaleProducts(saleId: string, productIds: string[]) {
  const data = await graphql<{ metaobjectUpdate: { userErrors: UserError[] } }>(
    `#graphql
    mutation SetSaleProducts($id: ID!, $metaobject: MetaobjectUpdateInput!) {
      metaobjectUpdate(id: $id, metaobject: $metaobject) {
        userErrors { field message }
      }
    }`,
    {
      id: saleId,
      metaobject: {
        fields: [{ key: "products", value: JSON.stringify(productIds) }],
      },
    },
  );
  assertNoUserErrors(data.metaobjectUpdate.userErrors);
}

async function deleteSale(saleId: string) {
  const data = await graphql<{ metaobjectDelete: { userErrors: UserError[] } }>(
    `#graphql
    mutation DeleteSale($id: ID!) {
      metaobjectDelete(id: $id) {
        userErrors { field message }
      }
    }`,
    { id: saleId },
  );
  assertNoUserErrors(data.metaobjectDelete.userErrors);
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Creates the sale, then updates products one by one. Each product is first
 * marked with its original prices and only then repriced, so a product never
 * has sale prices without a way back. If repricing fails, the mark is removed.
 */
export async function startSale(
  input: SaleInput,
  products: SaleProduct[],
  currencyCode: string,
  onProgress?: Progress,
): Promise<RunResult> {
  const digits = currencyDigits(currencyCode);
  const created = await graphql<{
    metaobjectCreate: { metaobject: { id: string } | null; userErrors: UserError[] };
  }>(
    `#graphql
    mutation CreateSale($metaobject: MetaobjectCreateInput!) {
      metaobjectCreate(metaobject: $metaobject) {
        metaobject { id }
        userErrors { field message }
      }
    }`,
    {
      metaobject: {
        type: "$app:sale",
        fields: [
          { key: "title", value: input.title },
          { key: "discount", value: String(input.discount) },
          ...(input.endsAt ? [{ key: "ends_at", value: input.endsAt }] : []),
          { key: "products", value: JSON.stringify(products.map((p) => p.id)) },
        ],
      },
    },
  );
  assertNoUserErrors(created.metaobjectCreate.userErrors);
  const saleId = created.metaobjectCreate.metaobject!.id;

  const started: string[] = [];
  const failures: Failure[] = [];

  for (const [index, product] of products.entries()) {
    try {
      const { variants } = await loadPrices(product.id);
      const originalPrices: OriginalPrices = Object.fromEntries(
        variants.map((v) => [
          v.id,
          { price: v.price, compareAtPrice: v.compareAtPrice },
        ]),
      );

      await markProduct(product.id, saleId, originalPrices);
      try {
        await setPrices(
          product.id,
          variants.map((v) => planVariant(v, input.discount, digits)),
        );
      } catch (error) {
        await unmarkProduct(product.id).catch(() => {});
        throw error;
      }
      started.push(product.id);
    } catch (error) {
      failures.push({ title: product.title, message: errorMessage(error) });
    }
    onProgress?.(index + 1, products.length);
  }

  if (started.length === 0) {
    await deleteSale(saleId).catch(() => {});
  } else if (failures.length > 0) {
    await setSaleProducts(saleId, started);
  }

  return { done: started.length, failures };
}

interface SaleNode {
  id: string;
  title: { value: string } | null;
  discount: { value: string } | null;
  endsAt: { value: string } | null;
  products: { value: string } | null;
}

const SALE_FIELDS = `#graphql
  fragment SaleFields on Metaobject {
    id
    title: field(key: "title") { value }
    discount: field(key: "discount") { value }
    endsAt: field(key: "ends_at") { value }
    products: field(key: "products") { value }
  }
`;

function toSale(node: SaleNode): Sale {
  let productIds: string[] = [];
  try {
    productIds = JSON.parse(node.products?.value ?? "[]");
  } catch {
    // A malformed list is treated as empty.
  }

  return {
    id: node.id,
    title: node.title?.value ?? "",
    discount: Number(node.discount?.value ?? 0),
    endsAt: node.endsAt?.value ?? null,
    productIds,
  };
}

/**
 * The products field's raw value is a JSON list of IDs, which is enough for
 * the list. Loading `references` here would cost up to 50 × 250 points and
 * exceed the 1000-point query limit; the sale page loads them a page at a time.
 */
export async function listSales(): Promise<Sale[]> {
  const data = await graphql<{ metaobjects: { nodes: SaleNode[] } }>(
    `#graphql
    query Sales {
      metaobjects(type: "$app:sale", first: 50, sortKey: "updated_at", reverse: true) {
        nodes { ...SaleFields }
      }
    }
    ${SALE_FIELDS}`,
  );

  return data.metaobjects.nodes.map(toSale);
}

export const SALE_PRODUCTS_PAGE_SIZE = 25;

interface MoneyV2 {
  amount: string;
  currencyCode: string;
}

interface SaleProductNode {
  id: string;
  title: string;
  status: string;
  featuredMedia: { preview: { image: { url: string; altText: string | null } | null } | null } | null;
  priceRangeV2: { minVariantPrice: MoneyV2; maxVariantPrice: MoneyV2 };
  compareAtPriceRange: { maxVariantCompareAtPrice: MoneyV2 } | null;
}

/**
 * Loads one page of the sale's products with cursor pagination: `after`
 * moves forward (`first`), `before` moves back (`last`). Returns null when
 * the sale doesn't exist, for example after it was ended.
 */
export async function loadSaleDetails(
  id: string,
  page: PageRequest = {},
): Promise<{ sale: Sale; products: SaleProductRow[]; pageInfo: PageInfo } | null> {
  const backwards = Boolean(page.before);
  const data = await graphql<{
    metaobject: (SaleNode & {
      productPage: {
        references: { pageInfo: PageInfo; nodes: SaleProductNode[] } | null;
      } | null;
    }) | null;
  }>(
    `#graphql
    query SaleDetails($id: ID!, $first: Int, $after: String, $last: Int, $before: String) {
      metaobject(id: $id) {
        ...SaleFields
        productPage: field(key: "products") {
          references(first: $first, after: $after, last: $last, before: $before) {
            pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
            nodes {
              ... on Product {
                id
                title
                status
                featuredMedia { preview { image { url(transform: {maxWidth: 80}) altText } } }
                priceRangeV2 {
                  minVariantPrice { amount currencyCode }
                  maxVariantPrice { amount currencyCode }
                }
                compareAtPriceRange { maxVariantCompareAtPrice { amount currencyCode } }
              }
            }
          }
        }
      }
    }
    ${SALE_FIELDS}`,
    backwards
      ? { id, last: SALE_PRODUCTS_PAGE_SIZE, before: page.before }
      : { id, first: SALE_PRODUCTS_PAGE_SIZE, after: page.after ?? null },
  );

  if (!data.metaobject) return null;
  const references = data.metaobject.productPage?.references;

  return {
    sale: toSale(data.metaobject),
    pageInfo: references?.pageInfo ?? {
      hasNextPage: false,
      hasPreviousPage: false,
      startCursor: null,
      endCursor: null,
    },
    products: (references?.nodes ?? [])
      .filter((node) => node?.id)
      .map((node) => {
        const compareAt = node.compareAtPriceRange?.maxVariantCompareAtPrice;
        return {
          id: node.id,
          title: node.title,
          status: node.status,
          imageUrl: node.featuredMedia?.preview?.image?.url ?? null,
          imageAlt: node.featuredMedia?.preview?.image?.altText ?? node.title,
          currencyCode: node.priceRangeV2.minVariantPrice.currencyCode,
          minPrice: node.priceRangeV2.minVariantPrice.amount,
          maxPrice: node.priceRangeV2.maxVariantPrice.amount,
          compareAtPrice: compareAt && Number(compareAt.amount) > 0 ? compareAt.amount : null,
        };
      }),
  };
}

/**
 * Restores the saved prices of every product in the sale and removes the
 * sale. Variants added during the sale have no saved price and are left
 * alone. Products whose `$app.sale` points elsewhere are only detached.
 */
export async function endSale(
  sale: Sale,
  onProgress?: Progress,
): Promise<RunResult> {
  const { products } = sale.productIds.length
    ? await loadProducts(sale.productIds)
    : { products: [] };

  const remaining: string[] = [];
  const failures: Failure[] = [];
  let done = 0;

  for (const [index, product] of products.entries()) {
    try {
      if (product.saleId === sale.id) await restoreProduct(product.id);
      done += 1;
    } catch (error) {
      remaining.push(product.id);
      failures.push({ title: product.title, message: errorMessage(error) });
    }
    onProgress?.(index + 1, products.length);
  }

  if (remaining.length === 0) {
    await deleteSale(sale.id);
  } else {
    await setSaleProducts(sale.id, remaining);
  }

  return { done, failures };
}

/** Puts back the saved prices and removes the product's sale metafields. */
async function restoreProduct(productId: string) {
  const { variants, originalPrices } = await loadPrices(productId);
  const originals = originalPrices ?? {};
  const restore = variants
    .filter((v) => originals[v.id])
    .map((v) => ({ id: v.id, ...originals[v.id] }));

  if (restore.length > 0) await setPrices(productId, restore);
  await unmarkProduct(productId);
}

/**
 * Takes one product out of a sale: restores its prices, then drops it from
 * the sale's product list. The list is read fresh rather than taken from the
 * page, so a change made in another tab isn't overwritten. Removing the last
 * product deletes the sale.
 */
export async function removeProductFromSale(
  saleId: string,
  productId: string,
): Promise<{ saleDeleted: boolean }> {
  const data = await graphql<{ metaobject: SaleNode | null }>(
    `#graphql
    query SaleForRemoval($id: ID!) {
      metaobject(id: $id) { ...SaleFields }
    }
    ${SALE_FIELDS}`,
    { id: saleId },
  );
  if (!data.metaobject) throw new Error("This sale doesn't exist anymore");

  const [product] = (await loadProducts([productId])).products;
  if (product?.saleId === saleId) await restoreProduct(productId);

  const remaining = toSale(data.metaobject).productIds.filter((id) => id !== productId);
  if (remaining.length === 0) {
    await deleteSale(saleId);
    return { saleDeleted: true };
  }

  await setSaleProducts(saleId, remaining);
  return { saleDeleted: false };
}
