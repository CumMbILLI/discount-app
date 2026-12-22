import {useEffect, useState} from 'preact/hooks';
import {useLocation} from 'preact-iso';
import {endSale, listSales} from '../../../../shared/models/sale';
import {gidToId} from '../../../../shared/utils/gid';

/** @typedef {import('../../../../shared/models/sale').Sale} Sale */
/** @typedef {import('../../../../shared/models/sale').Failure} Failure */

const MODAL_ID = 'end-sale-modal';

export default function SalesPage() {
  const location = useLocation();
  const [sales, setSales] = useState(/** @type {Sale[]} */ ([]));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(/** @type {Sale | null} */ (null));
  const [ending, setEnding] = useState(/** @type {{id: string, done: number, total: number} | null} */ (null));
  const [failures, setFailures] = useState(/** @type {Failure[]} */ ([]));

  const refresh = async () => {
    try {
      setSales(await listSales());
      setError('');
    } catch (loadError) {
      setError(messageOf(loadError));
    }
    setLoading(false);
  };

  useEffect(() => {
    refresh();
  }, []);

  const confirmEnd = async () => {
    const sale = pending;
    if (!sale) return;

    setFailures([]);
    setEnding({id: sale.id, done: 0, total: sale.productIds.length});
    try {
      const result = await endSale(sale, (done, total) => setEnding({id: sale.id, done, total}));
      setFailures(result.failures);
      shopify.toast.show(
        result.failures.length ? `Restored ${result.done} products, some failed` : `“${sale.title}” ended`,
        {isError: result.failures.length > 0},
      );
    } catch (endError) {
      shopify.toast.show(messageOf(endError), {isError: true});
    }
    setEnding(null);
    setPending(null);
    await refresh();
  };

  /**
   * `s-link` is rendered by the admin, so the router doesn't see the click.
   * Route in-app, but let modifier clicks open a new tab as usual.
   *
   * @param {Event} event
   * @param {string} id
   */
  const openSale = (event, id) => {
    const mouseEvent = /** @type {MouseEvent} */ (event);
    if (mouseEvent.metaKey || mouseEvent.ctrlKey || mouseEvent.shiftKey || mouseEvent.altKey) return;
    mouseEvent.preventDefault();
    location.route(`/sales/${id}`);
  };

  return (
    <s-page heading="Sales">
      <s-link slot="breadcrumb-actions" href="/">
        Home
      </s-link>

      {error ? <s-banner tone="critical">{error}</s-banner> : null}

      {failures.length > 0 ? (
        <s-banner tone="critical" heading="Some products weren't restored. End the sale again to retry.">
          <s-unordered-list>
            {failures.map((failure) => (
              <s-list-item key={failure.title}>
                {failure.title}: {failure.message}
              </s-list-item>
            ))}
          </s-unordered-list>
        </s-banner>
      ) : null}

      {!loading && sales.length === 0 ? (
        <s-section accessibilityLabel="No sales">
          <s-grid gap="base" justifyItems="center" paddingBlock="large-400">
            <s-heading>No sales running</s-heading>
            <s-paragraph>
              Go to Products, select the products, then choose More actions → Start sale.
            </s-paragraph>
            <s-button href="shopify://admin/products">Open products</s-button>
          </s-grid>
        </s-section>
      ) : null}

      {loading || sales.length > 0 ? (
        <s-section padding="none" accessibilityLabel="Sales">
          <s-table loading={loading}>
            <s-table-header-row>
              <s-table-header listSlot="primary">Sale</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header listSlot="labeled" format="numeric">
                Discount
              </s-table-header>
              <s-table-header listSlot="labeled" format="numeric">
                Products
              </s-table-header>
              <s-table-header listSlot="labeled">Ends</s-table-header>
              <s-table-header>Action</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {sales.map((sale) => {
                const expired = Boolean(sale.endsAt) && new Date(sale.endsAt) < new Date();
                const busy = ending?.id === sale.id;
                const id = gidToId(sale.id);
                const linkId = `sale-link-${id}`;

                return (
                  <s-table-row key={sale.id} clickDelegate={linkId}>
                    <s-table-cell>
                      <s-link id={linkId} href={`/sales/${id}`} onClick={(event) => openSale(event, id)}>
                        {sale.title}
                      </s-link>
                    </s-table-cell>
                    <s-table-cell>
                      <s-badge tone={expired ? 'warning' : 'success'}>
                        {expired ? 'Expired, prices still reduced' : 'Active'}
                      </s-badge>
                    </s-table-cell>
                    <s-table-cell>−{sale.discount}%</s-table-cell>
                    <s-table-cell>{sale.productIds.length}</s-table-cell>
                    <s-table-cell>{sale.endsAt ? formatDate(sale.endsAt) : 'No end date'}</s-table-cell>
                    <s-table-cell>
                      <s-button
                        tone="critical"
                        commandFor={MODAL_ID}
                        command="--show"
                        loading={busy}
                        disabled={Boolean(ending)}
                        onClick={() => setPending(sale)}
                      >
                        {busy ? `Restoring ${ending.done}/${ending.total}` : 'End sale'}
                      </s-button>
                    </s-table-cell>
                  </s-table-row>
                );
              })}
            </s-table-body>
          </s-table>
        </s-section>
      ) : null}

      <s-section slot="aside" heading="How it works">
        <s-paragraph>
          Starting a sale saves each variant's price and compare-at price, then lowers the price. The
          old price becomes the compare-at price, so your theme shows it crossed out.
        </s-paragraph>
        <s-paragraph>
          Ending a sale restores the saved prices exactly. Sales don't end on their own: when the end
          date passes, the badge disappears from the store but prices stay reduced until you end the
          sale here.
        </s-paragraph>
      </s-section>

      <s-modal id={MODAL_ID} heading={`End “${pending?.title ?? ''}”?`}>
        <s-paragraph>
          Prices of {pending?.productIds.length ?? 0} products go back to what they were before the sale.
          Any price you changed by hand during the sale is overwritten.
        </s-paragraph>
        <s-button
          slot="primary-action"
          variant="primary"
          tone="critical"
          commandFor={MODAL_ID}
          command="--hide"
          onClick={confirmEnd}
        >
          End sale
        </s-button>
        <s-button slot="secondary-actions" commandFor={MODAL_ID} command="--hide">
          Cancel
        </s-button>
      </s-modal>
    </s-page>
  );
}

/** @param {string} iso */
function formatDate(iso) {
  return new Date(iso).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'});
}

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}
