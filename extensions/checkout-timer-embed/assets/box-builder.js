/**
 * <box-builder> — "Build your box" app block.
 *
 * The buyer picks items until the box is full, then the box product and every
 * picked variant are added to the cart in one request. All of them share a
 * `_box_id` line property; the `bundle-transform` cart transform uses it to
 * merge a complete box into one bundle line with the box discount, and the
 * `box-validation` function blocks checkout while a box is incomplete.
 */
(() => {
  'use strict';

  if (customElements.get('box-builder')) return;

  class BoxBuilder extends HTMLElement {
    static #BOX_ID_PROPERTY = '_box_id';

    #size = 0;
    #discount = 0;
    #formatter;
    #items = [];
    #statusElement;
    #totalElement;
    #submitButton;
    #errorElement;
    #abortController = null;

    connectedCallback() {
      this.#size = readInteger(this.getAttribute('size'));
      this.#discount = Math.min(Math.max(readInteger(this.getAttribute('discount')), 0), 100);
      this.#formatter = createFormatter(this.getAttribute('locale'), this.getAttribute('currency'));

      this.#statusElement = this.querySelector('[data-box-status]');
      this.#totalElement = this.querySelector('[data-box-total]');
      this.#submitButton = this.querySelector('[data-box-submit]');
      this.#errorElement = this.querySelector('[data-box-error]');

      this.#items = [...this.querySelectorAll('[data-box-item]')].map((element) => ({
        element,
        variant: element.querySelector('[data-box-variant]'),
        price: element.querySelector('[data-box-price]'),
        quantity: element.querySelector('[data-box-quantity]'),
        decrease: element.querySelector('[data-box-decrease]'),
        increase: element.querySelector('[data-box-increase]'),
        count: 0,
      }));

      this.#abortController = new AbortController();
      const {signal} = this.#abortController;

      this.addEventListener('click', (event) => this.#onClick(event), {signal});
      this.addEventListener('change', (event) => this.#onChange(event), {signal});

      this.#render();
    }

    disconnectedCallback() {
      this.#abortController?.abort();
      this.#abortController = null;
    }

    get #selectedCount() {
      return this.#items.reduce((sum, item) => sum + item.count, 0);
    }

    #onClick(event) {
      const button = event.target.closest('button');
      if (!button || !this.contains(button)) return;

      if (button.hasAttribute('data-box-submit')) {
        this.#submit();
        return;
      }

      const item = this.#items.find((entry) => entry.element.contains(button));
      if (!item) return;

      if (button.hasAttribute('data-box-increase') && this.#selectedCount < this.#size) {
        item.count += 1;
      } else if (button.hasAttribute('data-box-decrease') && item.count > 0) {
        item.count -= 1;
      }
      this.#render();
    }

    #onChange(event) {
      if (!event.target.matches('[data-box-variant]')) return;
      this.#render();
    }

    #render() {
      const selected = this.#selectedCount;
      const full = selected === this.#size;
      let original = 0;

      for (const item of this.#items) {
        const price = variantPrice(item.variant);
        original += price * item.count;

        item.price.textContent = this.#format(price);
        item.quantity.textContent = String(item.count);
        item.decrease.disabled = item.count === 0;
        item.increase.disabled = full;
        item.element.classList.toggle('box-builder__item--selected', item.count > 0);
      }

      const total = Math.round(original * (1 - this.#discount / 100));

      this.#statusElement.textContent = fillTemplate(this.getAttribute('status-text'), {
        count: selected,
        size: this.#size,
      });
      this.#totalElement.textContent = fillTemplate(this.getAttribute('total-text'), {
        total: this.#format(total),
        original: this.#format(original),
      });
      this.#submitButton.disabled = !full;
    }

    async #submit() {
      // The theme editor shows the block without touching the cart.
      if (this.getAttribute('design-mode') === 'true') return;
      if (this.#selectedCount !== this.#size) return;

      const properties = {[BoxBuilder.#BOX_ID_PROPERTY]: createBoxId()};
      const items = [
        {id: Number(this.getAttribute('box-variant-id')), quantity: 1, properties},
        ...this.#items
          .filter((item) => item.count > 0)
          .map((item) => ({id: Number(item.variant.value), quantity: item.count, properties})),
      ];

      this.#submitButton.disabled = true;
      this.#submitButton.setAttribute('aria-busy', 'true');
      this.#errorElement.hidden = true;

      try {
        const response = await fetch(`${window.Shopify?.routes?.root ?? '/'}cart/add.js`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Accept: 'application/json'},
          body: JSON.stringify({items}),
        });

        if (!response.ok) {
          const error = await response.json().catch(() => null);
          throw new Error(error?.description || error?.message || response.statusText);
        }

        window.location.href = this.getAttribute('cart-url') || '/cart';
      } catch (error) {
        this.#errorElement.textContent = error.message;
        this.#errorElement.hidden = false;
        this.#submitButton.removeAttribute('aria-busy');
        this.#render();
      }
    }

    #format(cents) {
      return this.#formatter ? this.#formatter.format(cents / 100) : (cents / 100).toFixed(2);
    }
  }

  customElements.define('box-builder', BoxBuilder);

  // Cart prices are always in hundredths of the currency unit.
  function variantPrice(input) {
    const source = input.tagName === 'SELECT' ? input.selectedOptions[0] : input;
    return readInteger(source?.dataset.price);
  }

  function createFormatter(locale, currency) {
    try {
      return new Intl.NumberFormat(locale || undefined, {style: 'currency', currency});
    } catch {
      return null;
    }
  }

  function createBoxId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function fillTemplate(template, values) {
    return (template ?? '').replace(/\[(\w+)\]/g, (match, key) => (key in values ? values[key] : match));
  }

  function readInteger(raw) {
    const value = Number.parseInt(raw, 10);
    return Number.isNaN(value) ? 0 : value;
  }
})();
