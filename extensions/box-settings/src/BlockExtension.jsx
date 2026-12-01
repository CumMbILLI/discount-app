import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect, useState} from 'preact/hooks';

const LOAD_QUERY = `query BoxSettings($id: ID!) {
  product(id: $id) {
    boxCollection: metafield(key: "box_collection") {
      reference {
        ... on Collection {
          id
          title
        }
      }
    }
    boxSize: metafield(key: "box_size") {
      jsonValue
    }
    boxDiscount: metafield(key: "box_discount") {
      jsonValue
    }
  }
}`;

const SAVE_MUTATION = `mutation SaveBoxSettings($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) {
    userErrors {
      field
      message
    }
  }
}`;

const DELETE_MUTATION = `mutation DeleteBoxSettings($metafields: [MetafieldIdentifierInput!]!) {
  metafieldsDelete(metafields: $metafields) {
    userErrors {
      field
      message
    }
  }
}`;

const KEYS = ['box_collection', 'box_size', 'box_discount'];

/**
 * Runs an Admin GraphQL operation with the app's direct API access.
 *
 * @param {string} query
 * @param {Record<string, unknown>} variables
 * @returns {Promise<{data?: any, errors?: {message: string}[]}>}
 */
function runQuery(query, variables) {
  return shopify.query(query, {variables});
}

export default async () => {
  render(<Extension />, document.body);
};

function Extension() {
  const {i18n, data} = shopify;
  const productId = data.selected[0]?.id;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [collection, setCollection] = useState(null);
  const [size, setSize] = useState('');
  const [discount, setDiscount] = useState('');
  const [message, setMessage] = useState(null);

  useEffect(() => {
    if (!productId) return;

    (async () => {
      const {data: result, errors} = await runQuery(LOAD_QUERY, {id: productId});
      const product = result?.product;

      if (errors?.length) {
        setMessage({tone: 'critical', text: errors[0].message});
      } else if (product) {
        setCollection(product.boxCollection?.reference ?? null);
        setSize(product.boxSize?.jsonValue != null ? String(product.boxSize.jsonValue) : '');
        setDiscount(product.boxDiscount?.jsonValue != null ? String(product.boxDiscount.jsonValue) : '');
      }
      setLoading(false);
    })();
  }, [productId]);

  const sizeNumber = Number.parseInt(size, 10);
  const discountNumber = discount === '' ? 0 : Number.parseInt(discount, 10);
  const sizeError = size !== '' && !(sizeNumber >= 1 && sizeNumber <= 50) ? i18n.translate('sizeError') : undefined;
  const discountError =
    !(discountNumber >= 0 && discountNumber <= 100) ? i18n.translate('discountError') : undefined;
  const canSave = Boolean(collection) && sizeNumber >= 1 && !sizeError && !discountError;

  const pickCollection = async () => {
    const selection = await shopify.resourcePicker({
      type: 'collection',
      action: 'select',
      multiple: false,
      selectionIds: collection ? [{id: collection.id}] : [],
    });
    if (selection?.length) {
      setCollection({id: selection[0].id, title: selection[0].title});
      setMessage(null);
    }
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);

    const {data: result, errors} = await runQuery(SAVE_MUTATION, {
        metafields: [
          {ownerId: productId, key: 'box_collection', type: 'collection_reference', value: collection.id},
          {ownerId: productId, key: 'box_size', type: 'number_integer', value: String(sizeNumber)},
          {ownerId: productId, key: 'box_discount', type: 'number_integer', value: String(discountNumber)},
        ],
    });

    showResult(errors, result?.metafieldsSet?.userErrors, i18n.translate('saved'));
    setSaving(false);
  };

  const remove = async () => {
    setSaving(true);
    setMessage(null);

    const {data: result, errors} = await runQuery(DELETE_MUTATION, {
      metafields: KEYS.map((key) => ({ownerId: productId, namespace: '$app', key})),
    });

    if (showResult(errors, result?.metafieldsDelete?.userErrors, i18n.translate('removed'))) {
      setCollection(null);
      setSize('');
      setDiscount('');
    }
    setSaving(false);
  };

  const showResult = (errors, userErrors, successText) => {
    const problem = errors?.[0]?.message ?? userErrors?.[0]?.message;
    setMessage(problem ? {tone: 'critical', text: problem} : {tone: 'success', text: successText});
    return !problem;
  };

  if (loading) {
    return (
      <s-admin-block heading={i18n.translate('heading')}>
        <s-spinner accessibilityLabel={i18n.translate('loading')} />
      </s-admin-block>
    );
  }

  return (
    <s-admin-block
      heading={i18n.translate('heading')}
      collapsedSummary={String(
        collection && sizeNumber >= 1
          ? i18n.translate('summary', {size: sizeNumber, collection: collection.title, discount: discountNumber})
          : i18n.translate('notConfigured'),
      )}
    >
      <s-stack direction="block" gap="base">
        <s-paragraph color="subdued">{i18n.translate('help')}</s-paragraph>

        {message ? <s-banner tone={message.tone}>{message.text}</s-banner> : null}

        <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
          <s-stack direction="block" gap="small-200">
            <s-text type="strong">{i18n.translate('collection')}</s-text>
            <s-text color="subdued">{collection ? collection.title : i18n.translate('noCollection')}</s-text>
          </s-stack>
          <s-button onClick={pickCollection} disabled={saving}>
            {collection ? i18n.translate('changeCollection') : i18n.translate('chooseCollection')}
          </s-button>
        </s-stack>

        <s-number-field
          label={i18n.translate('size')}
          details={i18n.translate('sizeDetails')}
          value={size}
          min={1}
          max={50}
          step={1}
          error={sizeError}
          disabled={saving}
          onInput={(event) => setSize(event.currentTarget.value)}
        />

        <s-number-field
          label={i18n.translate('discount')}
          details={i18n.translate('discountDetails')}
          value={discount}
          min={0}
          max={100}
          step={1}
          suffix="%"
          error={discountError}
          disabled={saving}
          onInput={(event) => setDiscount(event.currentTarget.value)}
        />

        <s-stack direction="inline" gap="base" justifyContent="end">
          <s-button tone="critical" variant="tertiary" onClick={remove} disabled={saving || !collection}>
            {i18n.translate('remove')}
          </s-button>
          <s-button variant="primary" onClick={save} loading={saving} disabled={!canSave}>
            {i18n.translate('save')}
          </s-button>
        </s-stack>
      </s-stack>
    </s-admin-block>
  );
}
