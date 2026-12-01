// @ts-check

/**
 * @typedef {import("../generated/api").CartValidationsGenerateRunInput} CartValidationsGenerateRunInput
 * @typedef {import("../generated/api").CartValidationsGenerateRunResult} CartValidationsGenerateRunResult
 * @typedef {import("../generated/api").ValidationError} ValidationError
 * @typedef {CartValidationsGenerateRunInput["cart"]["lines"][number]} CartLine
 */

/**
 * Blocks checkout while a "Build your box" box is incomplete. Lines that
 * belong to one box share a `_box_id` property; the box product line carries
 * the size in its `$app.box_size` metafield.
 *
 * Items whose box product was removed are allowed: they're simply bought at
 * full price. A box the cart transform already merged is marked with
 * `_box_complete`, so it passes whether this function sees the merged or the
 * original lines.
 *
 * @param {CartValidationsGenerateRunInput} input
 * @returns {CartValidationsGenerateRunResult}
 */
export function cartValidationsGenerateRun(input) {
  /** @type {Map<string, CartLine[]>} */
  const boxes = new Map();

  for (const line of input.cart.lines) {
    const boxId = line.boxId?.value;
    if (boxId) boxes.set(boxId, [...(boxes.get(boxId) ?? []), line]);
  }

  /** @type {ValidationError[]} */
  const errors = [];
  for (const lines of boxes.values()) {
    const message = validateBox(lines);
    if (message) errors.push({message, target: '$.cart'});
  }

  return {operations: [{validationAdd: {errors}}]};
}

/**
 * @param {CartLine[]} lines
 * @returns {string | null} The error message, or null when the box is fine.
 */
function validateBox(lines) {
  if (lines.some((line) => line.boxComplete?.value === 'true')) return null;

  const boxLines = lines.filter((line) => readBoxSize(line) > 0);
  if (boxLines.length === 0) return null;

  const [boxLine] = boxLines;
  const title = boxLine.merchandise.__typename === 'ProductVariant' ? boxLine.merchandise.product.title : 'Box';

  if (boxLines.length > 1 || boxLine.quantity !== 1) {
    return `"${title}": add each box separately from its product page.`;
  }

  const size = readBoxSize(boxLine);
  const count = lines
    .filter((line) => line !== boxLine)
    .reduce((sum, line) => sum + line.quantity, 0);

  if (count === size) return null;

  return `"${title}" needs ${size} items but has ${count}. Add the missing items or remove the box from your cart.`;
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
