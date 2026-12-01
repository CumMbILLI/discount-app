// @ts-check

/**
 * @typedef {import("../generated/api").CartTransformRunInput} CartTransformRunInput
 * @typedef {import("../generated/api").CartTransformRunResult} CartTransformRunResult
 * @typedef {import("../generated/api").Operation} Operation
 * @typedef {import("../generated/api").ExpandedItem} ExpandedItem
 * @typedef {CartTransformRunInput["cart"]["lines"][number]} CartLine
 */

/**
 * @type {CartTransformRunResult}
 */
const NO_CHANGES = {
  operations: [],
};

// Shopify rejects expanded items with a larger quantity.
const MAX_ITEM_QUANTITY = 2000;

/**
 * Two kinds of bundles:
 *
 * - Product bundles: a line whose product has the `$app.bundle_items`
 *   metafield is expanded into its own variant plus each listed variant.
 * - Build-your-box: lines sharing a `_box_id` property (added by the
 *   "Build your box" block) are merged into one bundle once the box is
 *   complete, with the box product's `$app.box_discount` applied.
 *
 * @param {CartTransformRunInput} input
 * @returns {CartTransformRunResult}
 */
export function cartTransformRun(input) {
  /** @type {Operation[]} */
  const operations = [];
  /** @type {Map<string, CartLine[]>} */
  const boxes = new Map();

  for (const line of input.cart.lines) {
    const boxId = line.boxId?.value;
    if (boxId) {
      boxes.set(boxId, [...(boxes.get(boxId) ?? []), line]);
      continue;
    }

    const expand = buildExpandOperation(line);
    if (expand) operations.push(expand);
  }

  for (const [boxId, lines] of boxes) {
    const merge = buildMergeOperation(boxId, lines);
    if (merge) operations.push(merge);
  }

  return operations.length > 0 ? {operations} : NO_CHANGES;
}

/**
 * @param {CartLine} line
 * @returns {Operation | null}
 */
function buildExpandOperation(line) {
  if (line.merchandise.__typename !== 'ProductVariant') return null;

  const bundleItemIds = readVariantIds(line.merchandise.product.bundleItems?.jsonValue);
  if (bundleItemIds.length === 0) return null;

  return {
    lineExpand: {
      cartLineId: line.id,
      expandedCartItems: buildExpandedItems(line.merchandise.id, bundleItemIds),
    },
  };
}

/**
 * A box is complete when it has exactly one box product line (quantity 1) and
 * its items add up to the box size. Incomplete boxes are left alone at full
 * price; `box-validation` keeps them from reaching checkout.
 *
 * The box settings are read from the box product itself, never from line
 * properties, so buyers can't change the discount.
 *
 * @param {string} boxId
 * @param {CartLine[]} lines
 * @returns {Operation | null}
 */
function buildMergeOperation(boxId, lines) {
  const variants = lines.filter((line) => line.merchandise.__typename === 'ProductVariant');
  if (variants.length !== lines.length) return null;

  const boxLines = variants.filter((line) => readBoxSize(line) > 0);
  if (boxLines.length !== 1) return null;

  const [boxLine] = boxLines;
  if (boxLine.quantity !== 1 || boxLine.merchandise.__typename !== 'ProductVariant') return null;

  const items = variants.filter((line) => line !== boxLine);
  const itemCount = items.reduce((sum, line) => sum + line.quantity, 0);
  if (items.length === 0 || itemCount !== readBoxSize(boxLine)) return null;

  const discount = readDiscount(boxLine.merchandise.product.boxDiscount?.jsonValue);

  return {
    linesMerge: {
      parentVariantId: boxLine.merchandise.id,
      cartLines: [boxLine, ...items].map((line) => ({cartLineId: line.id, quantity: line.quantity})),
      ...(discount > 0 ? {price: {percentageDecrease: {value: discount}}} : {}),
      // Lets `box-validation` recognise the merged line whichever cart it sees.
      attributes: [
        {key: '_box_id', value: boxId},
        {key: '_box_complete', value: 'true'},
      ],
    },
  };
}

/**
 * The parent variant comes first. A variant listed more than once (or the
 * parent variant listed again) becomes a single item with a higher quantity.
 *
 * @param {string} parentVariantId
 * @param {string[]} bundleItemIds
 * @returns {ExpandedItem[]}
 */
function buildExpandedItems(parentVariantId, bundleItemIds) {
  /** @type {Map<string, number>} */
  const quantities = new Map([[parentVariantId, 1]]);

  for (const id of bundleItemIds) {
    quantities.set(id, Math.min((quantities.get(id) ?? 0) + 1, MAX_ITEM_QUANTITY));
  }

  return Array.from(quantities, ([merchandiseId, quantity]) => ({merchandiseId, quantity}));
}

/**
 * @param {CartLine} line
 * @returns {number}
 */
function readBoxSize(line) {
  if (line.merchandise.__typename !== 'ProductVariant') return 0;
  const size = Number(line.merchandise.product.boxSize?.jsonValue);
  return Number.isInteger(size) && size > 0 ? size : 0;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function readDiscount(value) {
  const discount = Number(value);
  return Number.isFinite(discount) ? Math.min(Math.max(discount, 0), 100) : 0;
}

/**
 * A `list.variant_reference` metafield arrives as an array of variant GIDs.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function readVariantIds(value) {
  if (!Array.isArray(value)) return [];

  return value.filter(
    (id) => typeof id === 'string' && id.startsWith('gid://shopify/ProductVariant/'),
  );
}
