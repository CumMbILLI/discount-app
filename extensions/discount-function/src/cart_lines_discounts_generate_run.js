import {
  DiscountClass,
  OrderDiscountSelectionStrategy,
  ProductDiscountSelectionStrategy,
} from '../generated/api';


/**
  * @typedef {import("../generated/api").CartInput} RunInput
  * @typedef {import("../generated/api").CartLinesDiscountsGenerateRunResult} CartLinesDiscountsGenerateRunResult
  */

const DEFAULT_SETTINGS = {
  maxPercentage: 50,
  stepPercentage: 10,
  excludedProductIds: [],
};

/**
 * @param {RunInput} input
 * @returns {typeof DEFAULT_SETTINGS}
 */
function readSettings(input) {
  const raw = input.discount.metafield?.value;
  if (!raw) {
    return DEFAULT_SETTINGS;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return DEFAULT_SETTINGS;
  }

  return {
    maxPercentage: Number(parsed.maxPercentage ?? DEFAULT_SETTINGS.maxPercentage),
    stepPercentage: Number(
      parsed.stepPercentage ?? DEFAULT_SETTINGS.stepPercentage,
    ),
    excludedProductIds: Array.isArray(parsed.excludedProductIds)
      ? parsed.excludedProductIds
      : [],
  };
}

/**
  * @param {RunInput} input
  * @returns {CartLinesDiscountsGenerateRunResult}
  */

export function cartLinesDiscountsGenerateRun(input) {
  if (!input.cart.lines.length) {
    return {operations: []};
  }

  const hasOrderDiscountClass = input.discount.discountClasses.includes(
    DiscountClass.Order,
  );
  const hasProductDiscountClass = input.discount.discountClasses.includes(
    DiscountClass.Product,
  );

  if (!hasOrderDiscountClass && !hasProductDiscountClass) {
    return {operations: []};
  }

  const settings = readSettings(input);
  const excludedProductIds = new Set(settings.excludedProductIds);

  const isEligible = (line) => {
    const productId = line.merchandise?.product?.id;
    return !productId || !excludedProductIds.has(productId);
  };

  const eligibleLines = input.cart.lines.filter(isEligible);
  if (!eligibleLines.length) {
    return {operations: []};
  }

  const totalItems = eligibleLines.reduce((sum, line) => sum + line.quantity, 0);
  const percentage = Math.min(
    totalItems * settings.stepPercentage,
    settings.maxPercentage,
  );

  if (percentage <= 0) {
    return {operations: []};
  }

  const maxCartLine = eligibleLines.reduce((maxLine, line) => {
    if (
      Number(line.cost.subtotalAmount.amount) >
      Number(maxLine.cost.subtotalAmount.amount)
    ) {
      return line;
    }
    return maxLine;
  }, eligibleLines[0]);

  const operations = [];

  if (hasOrderDiscountClass) {
    operations.push({
      orderDiscountsAdd: {
        candidates: [
          {
            message: `${percentage}% OFF ORDER`,
            targets: [
              {
                orderSubtotal: {
                  excludedCartLineIds: input.cart.lines
                    .filter((line) => !isEligible(line))
                    .map((line) => line.id),
                },
              },
            ],
            value: {
              percentage: {
                value: percentage,
              },
            },
          },
        ],
        selectionStrategy: OrderDiscountSelectionStrategy.First,
      },
    });
  }

  if (hasProductDiscountClass) {
    operations.push({
      productDiscountsAdd: {
        candidates: [
          {
            message: `${percentage}% OFF PRODUCT`,
            targets: [
              {
                cartLine: {
                  id: maxCartLine.id,
                },
              },
            ],
            value: {
              percentage: {
                value: percentage,
              },
            },
          },
        ],
        selectionStrategy: ProductDiscountSelectionStrategy.First,
      },
    });
  }

  return {
    operations,
  };
}
