const API_VERSION = "2026-07";
const METAFIELD_NAMESPACE = "$app:discount";
const METAFIELD_KEY = "function-configuration";

export interface DiscountSettings {
  maxPercentage: number;
  stepPercentage: number;
  excludedProductIds: string[];
}

export type DiscountKind = "AUTOMATIC" | "CODE";

export const DEFAULT_SETTINGS: DiscountSettings = {
  maxPercentage: 50,
  stepPercentage: 10,
  excludedProductIds: [],
};

export const DEFAULT_CODE = "VOLUME";

export interface AppDiscount {
  id: string;
  title: string;
  status: string;
  kind: DiscountKind;
  code: string | null;
  settings: DiscountSettings;
}

export interface ProductSummary {
  id: string;
  title: string;
}

const DISCOUNT_TITLE = "Volume discount";

const DISCOUNT_CLASSES = ["PRODUCT", "SHIPPING"];

const COMBINES_WITH = {
  orderDiscounts: true,
  productDiscounts: true,
  shippingDiscounts: true,
};

async function gqlFetch(query: string, variables?: Record<string, unknown>) {
  const response = await fetch(`shopify:admin/api/${API_VERSION}/graphql.json`, {
    method: "POST",
    body: JSON.stringify({ query, variables }),
  });
  const json = await response.json();
  if (json.errors?.length) {
    throw new Error(json.errors[0].message);
  }
  return json;
}

function throwOnUserErrors(payload: { userErrors?: { message: string }[] }) {
  const errors = payload?.userErrors ?? [];
  if (errors.length) {
    throw new Error(errors.map((e) => e.message).join(", "));
  }
}

export function parseSettings(raw: string | null | undefined): DiscountSettings {
  if (!raw) return { ...DEFAULT_SETTINGS };

  let parsed: Partial<DiscountSettings>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }

  return {
    maxPercentage: Number(parsed.maxPercentage ?? DEFAULT_SETTINGS.maxPercentage),
    stepPercentage: Number(parsed.stepPercentage ?? DEFAULT_SETTINGS.stepPercentage),
    excludedProductIds: Array.isArray(parsed.excludedProductIds)
      ? parsed.excludedProductIds
      : [],
  };
}

function settingsMetafield(settings: DiscountSettings) {
  return {
    namespace: METAFIELD_NAMESPACE,
    key: METAFIELD_KEY,
    type: "json",
    value: JSON.stringify(settings),
  };
}

export async function getDiscountFunctionId(): Promise<string | null> {
  const json = await gqlFetch(`#graphql
    query DiscountFunction {
      shopifyFunctions(first: 1, apiType: "discount") {
        nodes { id }
      }
    }`);

  return json.data?.shopifyFunctions?.nodes?.[0]?.id ?? null;
}

export async function findAppDiscount(): Promise<AppDiscount | null> {
  const functionId = await getDiscountFunctionId();
  if (!functionId) return null;

  const json = await gqlFetch(
    `#graphql
    query AppDiscounts($namespace: String!, $key: String!) {
      discountNodes(first: 50) {
        nodes {
          id
          metafield(namespace: $namespace, key: $key) { value }
          discount {
            __typename
            ... on DiscountAutomaticApp {
              title
              status
              appDiscountType { functionId }
            }
            ... on DiscountCodeApp {
              title
              status
              appDiscountType { functionId }
              codes(first: 1) { nodes { code } }
            }
          }
        }
      }
    }`,
    { namespace: METAFIELD_NAMESPACE, key: METAFIELD_KEY },
  );

  const node = json.data?.discountNodes?.nodes?.find(
    (candidate: any) =>
      candidate.discount?.appDiscountType?.functionId === functionId,
  );
  if (!node) return null;

  const isCode = node.discount.__typename === "DiscountCodeApp";

  return {
    id: node.id,
    title: node.discount.title,
    status: node.discount.status,
    kind: isCode ? "CODE" : "AUTOMATIC",
    code: isCode ? (node.discount.codes?.nodes?.[0]?.code ?? null) : null,
    settings: parseSettings(node.metafield?.value),
  };
}

async function createAutomaticDiscount(
  functionId: string,
  settings: DiscountSettings,
): Promise<AppDiscount> {
  const json = await gqlFetch(
    `#graphql
    mutation CreateAutomaticDiscount($discount: DiscountAutomaticAppInput!) {
      discountAutomaticAppCreate(automaticAppDiscount: $discount) {
        automaticAppDiscount { discountId title status }
        userErrors { field code message }
      }
    }`,
    {
      discount: {
        title: DISCOUNT_TITLE,
        functionId,
        startsAt: new Date().toISOString(),
        discountClasses: DISCOUNT_CLASSES,
        combinesWith: COMBINES_WITH,
        metafields: [settingsMetafield(settings)],
      },
    },
  );

  const payload = json.data.discountAutomaticAppCreate;
  throwOnUserErrors(payload);

  return {
    id: payload.automaticAppDiscount.discountId,
    title: payload.automaticAppDiscount.title,
    status: payload.automaticAppDiscount.status,
    kind: "AUTOMATIC",
    code: null,
    settings,
  };
}

async function createCodeDiscount(
  functionId: string,
  settings: DiscountSettings,
  code: string,
): Promise<AppDiscount> {
  const json = await gqlFetch(
    `#graphql
    mutation CreateCodeDiscount($discount: DiscountCodeAppInput!) {
      discountCodeAppCreate(codeAppDiscount: $discount) {
        codeAppDiscount { discountId title status }
        userErrors { field code message }
      }
    }`,
    {
      discount: {
        title: DISCOUNT_TITLE,
        functionId,
        code,
        startsAt: new Date().toISOString(),
        discountClasses: DISCOUNT_CLASSES,
        combinesWith: COMBINES_WITH,
        metafields: [settingsMetafield(settings)],
      },
    },
  );

  const payload = json.data.discountCodeAppCreate;
  throwOnUserErrors(payload);

  return {
    id: payload.codeAppDiscount.discountId,
    title: payload.codeAppDiscount.title,
    status: payload.codeAppDiscount.status,
    kind: "CODE",
    code,
    settings,
  };
}

export async function createAppDiscount(
  settings: DiscountSettings,
  kind: DiscountKind,
  code: string,
): Promise<AppDiscount> {
  const functionId = await getDiscountFunctionId();
  if (!functionId) {
    throw new Error("Discount function is not deployed to this shop");
  }

  return kind === "CODE"
    ? createCodeDiscount(functionId, settings, code)
    : createAutomaticDiscount(functionId, settings);
}

export async function deleteAppDiscount(discount: AppDiscount): Promise<void> {
  if (discount.kind === "CODE") {
    const json = await gqlFetch(
      `#graphql
      mutation DeleteCodeDiscount($id: ID!) {
        discountCodeDelete(id: $id) {
          deletedCodeDiscountId
          userErrors { field code message }
        }
      }`,
      { id: discount.id },
    );
    throwOnUserErrors(json.data.discountCodeDelete);
    return;
  }

  const json = await gqlFetch(
    `#graphql
    mutation DeleteAutomaticDiscount($id: ID!) {
      discountAutomaticDelete(id: $id) {
        deletedAutomaticDiscountId
        userErrors { field code message }
      }
    }`,
    { id: discount.id },
  );
  throwOnUserErrors(json.data.discountAutomaticDelete);
}

export async function saveSettings(
  discountId: string,
  settings: DiscountSettings,
): Promise<void> {
  const json = await gqlFetch(
    `#graphql
    mutation SaveDiscountSettings($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { id }
        userErrors { field code message }
      }
    }`,
    { metafields: [{ ownerId: discountId, ...settingsMetafield(settings) }] },
  );

  throwOnUserErrors(json.data.metafieldsSet);
}

export async function updateDiscountCode(
  discountId: string,
  code: string,
): Promise<void> {
  const json = await gqlFetch(
    `#graphql
    mutation UpdateDiscountCode($id: ID!, $discount: DiscountCodeAppInput!) {
      discountCodeAppUpdate(id: $id, codeAppDiscount: $discount) {
        codeAppDiscount { discountId }
        userErrors { field code message }
      }
    }`,
    { id: discountId, discount: { code } },
  );

  throwOnUserErrors(json.data.discountCodeAppUpdate);
}

export async function applyDiscountConfig(
  current: AppDiscount | null,
  kind: DiscountKind,
  code: string,
  settings: DiscountSettings,
): Promise<AppDiscount> {
  if (!current) {
    return createAppDiscount(settings, kind, code);
  }

  if (current.kind !== kind) {
    await deleteAppDiscount(current);
    return createAppDiscount(settings, kind, code);
  }

  await saveSettings(current.id, settings);

  if (kind === "CODE" && code !== current.code) {
    await updateDiscountCode(current.id, code);
  }

  return {
    ...current,
    code: kind === "CODE" ? code : null,
    settings,
  };
}

export async function searchProducts(term: string): Promise<ProductSummary[]> {
  if (!term.trim()) return [];

  const json = await gqlFetch(
    `#graphql
    query SearchProducts($query: String!) {
      products(first: 10, query: $query) {
        nodes { id title }
      }
    }`,
    { query: `title:*${term.trim()}*` },
  );

  return json.data?.products?.nodes ?? [];
}

export async function fetchProductsByIds(
  ids: string[],
): Promise<ProductSummary[]> {
  if (!ids.length) return [];

  const json = await gqlFetch(
    `#graphql
    query ProductsByIds($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on Product { id title }
      }
    }`,
    { ids },
  );

  return (json.data?.nodes ?? []).filter(
    (node: ProductSummary | null): node is ProductSummary => Boolean(node?.id),
  );
}
