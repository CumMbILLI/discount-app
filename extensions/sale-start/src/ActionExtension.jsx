import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect, useState} from 'preact/hooks';
import {
  MAX_DISCOUNT,
  MIN_DISCOUNT,
  loadProducts,
  startSale,
} from '../../../shared/models/sale';

/** @typedef {import('../../../shared/models/sale').SaleProduct} SaleProduct */
/** @typedef {import('../../../shared/models/sale').RunResult} RunResult */

export default async () => {
  render(<Extension />, document.body);
};

function Extension() {
  const {i18n, close, data} = shopify;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [products, setProducts] = useState(/** @type {SaleProduct[]} */ ([]));
  const [currencyCode, setCurrencyCode] = useState('USD');

  const [title, setTitle] = useState('');
  const [discount, setDiscount] = useState('20');
  const [endDate, setEndDate] = useState('');

  const [progress, setProgress] = useState(/** @type {{done: number, total: number} | null} */ (null));
  const [result, setResult] = useState(/** @type {RunResult | null} */ (null));
  const [runError, setRunError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const loaded = await loadProducts(data.selected.map((item) => item.id));
        setProducts(loaded.products);
        setCurrencyCode(loaded.currencyCode);
      } catch (error) {
        setLoadError(String(error instanceof Error ? error.message : error));
      }
      setLoading(false);
    })();
  }, [data.selected]);

  const eligible = products.filter((product) => !product.saleId);
  const skipped = products.length - eligible.length;

  const discountNumber = Number(discount);
  const discountError =
    Number.isInteger(discountNumber) && discountNumber >= MIN_DISCOUNT && discountNumber <= MAX_DISCOUNT
      ? undefined
      : i18n.translate('discountError', {min: MIN_DISCOUNT, max: MAX_DISCOUNT});

  const today = new Date().toLocaleDateString('en-CA');
  const dateError = endDate && endDate < today ? i18n.translate('dateError') : undefined;

  const running = progress !== null && result === null;
  const canStart = !loading && !running && !result && eligible.length > 0 && !discountError && !dateError;

  const start = async () => {
    setRunError('');
    setProgress({done: 0, total: eligible.length});
    try {
      const outcome = await startSale(
        {
          title: title.trim() || i18n.translate('defaultTitle', {discount: discountNumber}),
          discount: discountNumber,
          // The end of the chosen day in the merchant's time zone.
          endsAt: endDate ? new Date(`${endDate}T23:59:59`).toISOString() : null,
        },
        eligible,
        currencyCode,
        (done, total) => setProgress({done, total}),
      );
      setResult(outcome);
    } catch (error) {
      setRunError(String(error instanceof Error ? error.message : error));
      setProgress(null);
    }
  };

  if (loading) {
    return (
      <s-admin-action heading={i18n.translate('heading')} loading>
        <s-text>{i18n.translate('loading')}</s-text>
        <s-button slot="primary-action" disabled>{i18n.translate('start')}</s-button>
        <s-button slot="secondary-actions" onClick={() => close()}>{i18n.translate('cancel')}</s-button>
      </s-admin-action>
    );
  }

  if (result) {
    return (
      <s-admin-action heading={i18n.translate('heading')}>
        <s-stack direction="block" gap="base">
          {result.done > 0 ? (
            <s-banner tone="success">{i18n.translate('started', {count: result.done})}</s-banner>
          ) : null}
          {result.failures.length > 0 ? (
            <s-banner tone="critical" heading={i18n.translate('failed', {count: result.failures.length})}>
              <s-unordered-list>
                {result.failures.map((failure) => (
                  <s-list-item key={failure.title}>
                    {failure.title}: {failure.message}
                  </s-list-item>
                ))}
              </s-unordered-list>
            </s-banner>
          ) : null}
        </s-stack>
        <s-button slot="primary-action" variant="primary" onClick={() => close()}>
          {i18n.translate('done')}
        </s-button>
      </s-admin-action>
    );
  }

  return (
    <s-admin-action heading={i18n.translate('heading')}>
      <s-stack direction="block" gap="base">
        {loadError ? <s-banner tone="critical">{loadError}</s-banner> : null}
        {runError ? <s-banner tone="critical">{runError}</s-banner> : null}
        {skipped > 0 ? (
          <s-banner tone="warning">{i18n.translate('skipped', {count: skipped})}</s-banner>
        ) : null}

        <s-paragraph>
          {i18n.translate('summary', {count: eligible.length})}
        </s-paragraph>

        <s-text-field
          label={i18n.translate('title')}
          placeholder={i18n.translate('defaultTitle', {discount: discountError ? 20 : discountNumber})}
          value={title}
          maxLength={100}
          disabled={running}
          onInput={(event) => setTitle(event.currentTarget.value)}
        />

        <s-number-field
          label={i18n.translate('discount')}
          value={discount}
          min={MIN_DISCOUNT}
          max={MAX_DISCOUNT}
          step={1}
          suffix="%"
          error={discountError}
          disabled={running}
          onInput={(event) => setDiscount(event.currentTarget.value)}
        />

        <s-date-field
          label={i18n.translate('endDate')}
          details={i18n.translate('endDateDetails')}
          value={endDate}
          error={dateError}
          disabled={running}
          onChange={(event) => setEndDate(event.currentTarget.value)}
        />

        <s-paragraph color="subdued">{i18n.translate('howItWorks')}</s-paragraph>

        {running ? (
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-spinner accessibilityLabel={i18n.translate('updating')} size="base" />
            <s-text>{i18n.translate('progress', {done: progress.done, total: progress.total})}</s-text>
          </s-stack>
        ) : null}
      </s-stack>

      <s-button slot="primary-action" variant="primary" onClick={start} loading={running} disabled={!canStart}>
        {i18n.translate('start')}
      </s-button>
      <s-button slot="secondary-actions" onClick={() => close()} disabled={running}>
        {i18n.translate('cancel')}
      </s-button>
    </s-admin-action>
  );
}
