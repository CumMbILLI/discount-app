import {useState, useEffect} from 'preact/hooks';
import {
  DEFAULT_SETTINGS,
  DEFAULT_CODE,
  findAppDiscount,
  applyDiscountConfig,
  searchProducts,
  fetchProductsByIds,
} from '../../../../shared/models/discount';

/**
 * @typedef {import('../../../../shared/models/discount').AppDiscount} AppDiscount
 * @typedef {import('../../../../shared/models/discount').DiscountKind} DiscountKind
 * @typedef {import('../../../../shared/models/discount').ProductSummary} ProductSummary
 *
 * @typedef {object} SettingsForm
 * @property {DiscountKind} kind
 * @property {string} code
 * @property {number} maxPercentage
 * @property {number} stepPercentage
 * @property {ProductSummary[]} excluded
 */

/** @type {SettingsForm} */
const EMPTY_FORM = {
  kind: 'AUTOMATIC',
  code: DEFAULT_CODE,
  maxPercentage: DEFAULT_SETTINGS.maxPercentage,
  stepPercentage: DEFAULT_SETTINGS.stepPercentage,
  excluded: [],
};

/**
 * @param {AppDiscount} discount
 * @param {ProductSummary[]} excluded
 * @returns {SettingsForm}
 */
function formFromDiscount(discount, excluded) {
  return {
    kind: discount.kind,
    code: discount.code ?? DEFAULT_CODE,
    maxPercentage: discount.settings.maxPercentage,
    stepPercentage: discount.settings.stepPercentage,
    excluded,
  };
}

/** @param {SettingsForm} form */
function toSettings(form) {
  return {
    maxPercentage: form.maxPercentage,
    stepPercentage: form.stepPercentage,
    excludedProductIds: form.excluded.map((product) => product.id),
  };
}

export default function SettingsPage() {
  const [status, setStatus] = useState('loading');
  const [discount, setDiscount] = useState(/** @type {AppDiscount | null} */ (null));
  const [form, setForm] = useState(/** @type {SettingsForm} */ ({...EMPTY_FORM}));
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState(/** @type {ProductSummary[]} */ ([]));
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(/** @type {string | null} */ (null));

  /**
   * @template {keyof SettingsForm} K
   * @param {K} key
   * @param {SettingsForm[K]} value
   */
  const setFormField = (key, value) => {
    setForm((prev) => ({...prev, [key]: value}));
  };

  useEffect(() => {
    (async () => {
      shopify.loading(true);
      try {
        const found = await findAppDiscount();
        if (found) {
          const excluded = await fetchProductsByIds(
            found.settings.excludedProductIds,
          );
          setDiscount(found);
          setForm(formFromDiscount(found, excluded));
        }
      } catch (loadError) {
        setError(`Failed to load settings: ${loadError.message}`);
      } finally {
        setStatus('idle');
        shopify.loading(false);
      }
    })();
  }, []);

  const handleApply = async () => {
    if (
      form.stepPercentage < 0 ||
      form.maxPercentage < 0 ||
      form.maxPercentage > 100
    ) {
      setError('Percentages must be between 0 and 100');
      return;
    }
    if (form.kind === 'CODE' && !form.code.trim()) {
      setError('A discount code is required');
      return;
    }

    setStatus('saving');
    setError(null);
    try {
      const applied = await applyDiscountConfig(
        discount,
        form.kind,
        form.code.trim(),
        toSettings(form),
      );
      setDiscount(applied);
      setForm(formFromDiscount(applied, form.excluded));
      shopify.toast.show(discount ? 'Settings saved' : 'Discount created');
    } catch (applyError) {
      setError(`Failed to save: ${applyError.message}`);
    } finally {
      setStatus('idle');
    }
  };

  const handleSearch = async () => {
    setSearching(true);
    setError(null);
    try {
      setSearchResults(await searchProducts(searchTerm));
    } catch (searchError) {
      setError(`Search failed: ${searchError.message}`);
    } finally {
      setSearching(false);
    }
  };

  /** @param {ProductSummary} product */
  const excludeProduct = (product) => {
    setForm((prev) =>
      prev.excluded.some((item) => item.id === product.id)
        ? prev
        : {...prev, excluded: [...prev.excluded, product]},
    );
  };

  /** @param {string} id */
  const includeProduct = (id) => {
    setForm((prev) => ({
      ...prev,
      excluded: prev.excluded.filter((product) => product.id !== id),
    }));
  };

  const isLoading = status === 'loading';
  const isBusy = status !== 'idle';
  const willRecreate = Boolean(discount) && discount.kind !== form.kind;

  return (
    <s-page heading="Discount settings">
      {!isLoading && (
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={handleApply}
          loading={status === 'saving'}
          disabled={isBusy}
        >
          {discount ? 'Save' : 'Create discount'}
        </s-button>
      )}

      {error && (
        <s-section>
          <s-banner tone="critical">{error}</s-banner>
        </s-section>
      )}

      {!isLoading && !discount && (
        <s-section>
          <s-banner tone="warning">
            The discount hasn't been created in this shop yet. Settings are
            stored on the discount, so it has to exist first.
          </s-banner>
        </s-section>
      )}

      {!isLoading && (
        <>
          <s-section heading="Discount type">
            <s-grid gap="base">
              <s-select
                label="How the discount applies"
                labelAccessibilityVisibility="visible"
                value={form.kind}
                onChange={(e) =>
                  setFormField(
                    'kind',
                    /** @type {DiscountKind} */ (
                      /** @type {HTMLSelectElement} */ (e.target).value
                    ),
                  )
                }
              >
                <s-option value="AUTOMATIC">
                  Automatic — applies on its own
                </s-option>
                <s-option value="CODE">
                  Discount code — customer enters a code
                </s-option>
              </s-select>

              {form.kind === 'CODE' && (
                <s-text-field
                  label="Discount code"
                  labelAccessibilityVisibility="visible"
                  placeholder="e.g. VOLUME"
                  value={form.code}
                  details="What the customer types at checkout."
                  onInput={(e) =>
                    setFormField(
                      'code',
                      /** @type {HTMLInputElement} */ (e.target).value,
                    )
                  }
                />
              )}

              {willRecreate && (
                <s-banner tone="warning">
                  Automatic and code discounts are separate objects in Shopify,
                  so saving this change deletes the current discount and creates
                  a new one. Its usage history won't carry over.
                </s-banner>
              )}
            </s-grid>
          </s-section>

          <s-section heading="Discount amount">
            <s-grid gap="base">
              <s-number-field
                label="Discount per item"
                labelAccessibilityVisibility="visible"
                value={String(form.stepPercentage)}
                min={0}
                max={100}
                step={1}
                suffix="%"
                details="Added for every item in the cart. 3 items with a 10% step give 30%."
                onInput={(e) =>
                  setFormField(
                    'stepPercentage',
                    Number(/** @type {HTMLInputElement} */ (e.target).value),
                  )
                }
              />
              <s-number-field
                label="Maximum discount"
                labelAccessibilityVisibility="visible"
                value={String(form.maxPercentage)}
                min={0}
                max={100}
                step={1}
                suffix="%"
                details="The discount never goes above this, no matter how big the cart is."
                onInput={(e) =>
                  setFormField(
                    'maxPercentage',
                    Number(/** @type {HTMLInputElement} */ (e.target).value),
                  )
                }
              />
              <s-paragraph>
                <s-text>
                  A cart of 4 eligible items currently gets{' '}
                  {Math.min(4 * form.stepPercentage, form.maxPercentage)}% off.
                </s-text>
              </s-paragraph>
            </s-grid>
          </s-section>

          <s-section heading="Excluded products">
            <s-stack gap="base">
              <s-paragraph>
                Excluded products don't receive the discount and don't count
                toward the per-item step.
              </s-paragraph>

              <s-stack direction="inline" gap="small" alignItems="end">
                <s-search-field
                  label="Search products"
                  labelAccessibilityVisibility="visible"
                  placeholder="e.g. T-shirt"
                  value={searchTerm}
                  onInput={(e) =>
                    setSearchTerm(
                      /** @type {HTMLInputElement} */ (e.target).value,
                    )
                  }
                />
                <s-button
                  onClick={handleSearch}
                  loading={searching}
                  disabled={!searchTerm.trim()}
                >
                  Search
                </s-button>
              </s-stack>

              {searchResults.length > 0 && (
                <s-stack gap="small-100">
                  {searchResults.map((product) => (
                    <s-stack
                      key={product.id}
                      direction="inline"
                      gap="small"
                      alignItems="center"
                    >
                      <s-text>{product.title}</s-text>
                      <s-button
                        variant="tertiary"
                        onClick={() => excludeProduct(product)}
                        disabled={form.excluded.some(
                          (item) => item.id === product.id,
                        )}
                      >
                        Exclude
                      </s-button>
                    </s-stack>
                  ))}
                </s-stack>
              )}

              {form.excluded.length === 0 ? (
                <s-paragraph>
                  <s-text tone="neutral">No products are excluded.</s-text>
                </s-paragraph>
              ) : (
                <s-table>
                  <s-table-header-row>
                    <s-table-header listSlot="primary">Product</s-table-header>
                    <s-table-header>Action</s-table-header>
                  </s-table-header-row>
                  <s-table-body>
                    {form.excluded.map((product) => (
                      <s-table-row key={product.id}>
                        <s-table-cell>{product.title}</s-table-cell>
                        <s-table-cell>
                          <s-button
                            variant="tertiary"
                            onClick={() => includeProduct(product.id)}
                          >
                            Remove
                          </s-button>
                        </s-table-cell>
                      </s-table-row>
                    ))}
                  </s-table-body>
                </s-table>
              )}
            </s-stack>
          </s-section>

          {discount && (
            <s-section slot="aside" heading="Discount">
              <s-stack gap="small">
                <s-paragraph>{discount.title}</s-paragraph>
                <s-badge tone={discount.status === 'ACTIVE' ? 'auto' : 'neutral'}>
                  {discount.status}
                </s-badge>
                <s-paragraph>
                  <s-text>
                    {discount.kind === 'CODE'
                      ? `Code: ${discount.code}`
                      : 'Applies automatically'}
                  </s-text>
                </s-paragraph>
              </s-stack>
            </s-section>
          )}
        </>
      )}
    </s-page>
  );
}
