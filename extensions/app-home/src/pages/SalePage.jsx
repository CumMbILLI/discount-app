import {useEffect, useState} from 'preact/hooks';
import {useLocation} from 'preact-iso';
import {loadSaleDetails, removeProductFromSale} from '../../../../shared/models/sale';
import {gidToId, idToGid} from '../../../../shared/utils/gid';

/** @typedef {import('../../../../shared/models/sale').Sale} Sale */
/** @typedef {import('../../../../shared/models/sale').SaleProductRow} SaleProductRow */
/** @typedef {import('../../../../shared/models/sale').PageInfo} PageInfo */
/** @typedef {import('../../../../shared/models/sale').PageRequest} PageRequest */

const MODAL_ID = 'remove-product-modal';

/** @param {{ id?: string }} props */
export default function SalePage({id}) {
  const location = useLocation();
  const [sale, setSale] = useState(/** @type {Sale | null} */ (null));
  const [products, setProducts] = useState(/** @type {SaleProductRow[]} */ ([]));
  const [pageInfo, setPageInfo] = useState(/** @type {PageInfo | null} */ (null));
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(/** @type {SaleProductRow | null} */ (null));
  const [removingId, setRemovingId] = useState(/** @type {string | null} */ (null));

  /** @param {PageRequest} [page] */
  const load = async (page) => {
    setLoading(true);
    try {
      const details = await loadSaleDetails(idToGid(id ?? ''), page);
      if (details) {
        setSale(details.sale);
        setProducts(details.products);
        setPageInfo(details.pageInfo);
      } else {
        setNotFound(true);
      }
      setError('');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [id]);

  const confirmRemove = async () => {
    const product = pending;
    if (!product || !sale) return;

    setRemovingId(product.id);
    try {
      const {saleDeleted} = await removeProductFromSale(sale.id, product.id);
      if (saleDeleted) {
        shopify.toast.show(`“${product.title}” removed. The sale had no products left and was ended.`);
        location.route('/sales');
        return;
      }
      shopify.toast.show(`“${product.title}” removed, prices restored`);
      // Reload from the first page: the removed row shifts the cursors.
      await load();
    } catch (removeError) {
      shopify.toast.show(removeError instanceof Error ? removeError.message : String(removeError), {isError: true});
    } finally {
      setRemovingId(null);
      setPending(null);
    }
  };

  const back = (
    <s-link slot="breadcrumb-actions" href="/sales" onClick={(event) => {
      event.preventDefault();
      location.route('/sales');
    }}>
      Sales
    </s-link>
  );

  if (notFound) {
    return (
      <s-page heading="Sale not found">
        {back}
        <s-section>
          <s-paragraph>This sale doesn't exist anymore. It may have been ended.</s-paragraph>
        </s-section>
      </s-page>
    );
  }

  const expired = Boolean(sale?.endsAt) && new Date(sale?.endsAt ?? 0) < new Date();
  const productCount = sale?.productIds.length ?? 0;

  return (
    <s-page heading={sale?.title ?? 'Sale'}>
      {back}

      {error ? <s-banner tone="critical">{error}</s-banner> : null}

      <s-section padding="none" accessibilityLabel="Products in this sale">
        <s-table
          loading={loading}
          paginate={Boolean(pageInfo?.hasNextPage || pageInfo?.hasPreviousPage)}
          hasNextPage={pageInfo?.hasNextPage ?? false}
          hasPreviousPage={pageInfo?.hasPreviousPage ?? false}
          onNextPage={() => load({after: pageInfo?.endCursor})}
          onPreviousPage={() => load({before: pageInfo?.startCursor})}
        >
          <s-table-header-row>
            <s-table-header listSlot="primary">Product</s-table-header>
            <s-table-header listSlot="inline">Status</s-table-header>
            <s-table-header listSlot="labeled" format="currency">
              Sale price
            </s-table-header>
            <s-table-header listSlot="labeled" format="currency">
              Was
            </s-table-header>
            <s-table-header>Action</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {products.map((product) => {
              const linkId = `product-link-${gidToId(product.id)}`;
              const format = moneyFormatter(product.currencyCode);

              return (
                <s-table-row key={product.id} clickDelegate={linkId}>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-200" alignItems="center">
                      <s-thumbnail src={product.imageUrl ?? undefined} alt={product.imageAlt} size="small" />
                      <s-link id={linkId} href={`shopify://admin/products/${gidToId(product.id)}`}>
                        {product.title}
                      </s-link>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={product.status === 'ACTIVE' ? 'success' : 'neutral'}>
                      {capitalize(product.status)}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    {product.minPrice === product.maxPrice
                      ? format(product.minPrice)
                      : `${format(product.minPrice)} – ${format(product.maxPrice)}`}
                  </s-table-cell>
                  <s-table-cell>{product.compareAtPrice ? format(product.compareAtPrice) : '—'}</s-table-cell>
                  <s-table-cell>
                    <s-button
                      variant="tertiary"
                      tone="critical"
                      icon="delete"
                      commandFor={MODAL_ID}
                      command="--show"
                      loading={removingId === product.id}
                      disabled={Boolean(removingId)}
                      accessibilityLabel={`Remove ${product.title} from the sale`}
                      onClick={() => setPending(product)}
                    >
                      Remove
                    </s-button>
                  </s-table-cell>
                </s-table-row>
              );
            })}
          </s-table-body>
        </s-table>
      </s-section>

      {sale ? (
        <s-section slot="aside" heading="Sale">
          <s-stack direction="block" gap="small">
            <s-badge tone={expired ? 'warning' : 'success'}>
              {expired ? 'Expired, prices still reduced' : 'Active'}
            </s-badge>
            <s-paragraph>Discount: −{sale.discount}%</s-paragraph>
            <s-paragraph>Products: {productCount}</s-paragraph>
            <s-paragraph>
              Ends: {sale.endsAt ? new Date(sale.endsAt).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}) : 'No end date'}
            </s-paragraph>
            <s-paragraph color="subdued">
              Prices are live values from your store, so they include any changes made during the sale.
            </s-paragraph>
          </s-stack>
        </s-section>
      ) : null}

      <s-modal id={MODAL_ID} heading={`Remove “${pending?.title ?? ''}” from the sale?`}>
        <s-paragraph>
          Its prices go back to what they were before the sale and the sale badge disappears from its page.
          {productCount === 1 ? ' This is the last product, so the sale will be ended.' : ''}
        </s-paragraph>
        <s-button
          slot="primary-action"
          variant="primary"
          tone="critical"
          commandFor={MODAL_ID}
          command="--hide"
          onClick={confirmRemove}
        >
          Remove product
        </s-button>
        <s-button slot="secondary-actions" commandFor={MODAL_ID} command="--hide">
          Cancel
        </s-button>
      </s-modal>
    </s-page>
  );
}

/** @param {string} currencyCode */
function moneyFormatter(currencyCode) {
  try {
    const formatter = new Intl.NumberFormat(undefined, {style: 'currency', currency: currencyCode});
    return (/** @type {string} */ amount) => formatter.format(Number(amount));
  } catch {
    return (/** @type {string} */ amount) => `${amount} ${currencyCode}`;
  }
}

/** @param {string} value */
function capitalize(value) {
  return value.charAt(0) + value.slice(1).toLowerCase();
}
