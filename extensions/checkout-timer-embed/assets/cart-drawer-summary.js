/**
 * <cart-drawer-summary> — cart price, discount and total (app embed).
 *
 * Clones the summary from its <template> into the theme's cart drawer, right
 * below the <cart-drawer-timer> banner when that embed is enabled. Amounts come
 * from the cart, so automatic discounts (including the app's discount function)
 * are shown exactly as checkout will apply them.
 *
 * Initial amounts come from Liquid. After the theme adds, changes or updates
 * the cart the new totals are only known to the server, so `cart.js` is fetched
 * once per burst of cart requests; `clear` needs no request.
 */
(() => {
  'use strict';

  if (customElements.get('cart-drawer-summary')) return;

  class CartDrawerSummary extends HTMLElement {
    static #CART_REQUEST = /\/cart\/(add|change|update|clear)(?:\.js)?(?:[?#]|$)/;

    static #AUTO_CONTAINERS = [
      'cart-drawer .drawer__inner',
      '#CartDrawer',
      'cart-drawer',
      '[data-cart-drawer]',
      '#cart-drawer',
      '.cart-drawer',
    ];

    static #DRAWER_HEADERS = '.drawer__header, .cart-drawer__header, [data-cart-drawer-header]';
    static #TIMER = '.cart-drawer-timer';

    #config;
    #summary;
    #priceElement;
    #discountElement;
    #totalElement;
    #discountRow;
    #formatter;
    #syncTimeout = null;
    #abortController = null;
    #domObserver = null;
    #requestObserver = null;

    connectedCallback() {
      const source = this.querySelector('template')?.content.firstElementChild;
      if (!source) return;

      this.#config = {
        hideWithoutDiscount: this.getAttribute('hide-without-discount') === 'true',
        containerSelector: (this.getAttribute('container-selector') ?? '').trim(),
        position: this.getAttribute('position') === 'bottom' ? 'bottom' : 'top',
      };

      this.#summary = source.cloneNode(true);
      this.#priceElement = this.#summary.querySelector('[data-cart-drawer-summary-price]');
      this.#discountElement = this.#summary.querySelector('[data-cart-drawer-summary-discount]');
      this.#totalElement = this.#summary.querySelector('[data-cart-drawer-summary-total]');
      this.#discountRow = this.#summary.querySelector('.cart-drawer-summary__row--discount');

      this.#render({
        item_count: readInteger(this.getAttribute('item-count')),
        original_total_price: readInteger(this.getAttribute('original-total')),
        total_discount: readInteger(this.getAttribute('total-discount')),
        total_price: readInteger(this.getAttribute('total')),
        currency: this.getAttribute('currency'),
      });

      this.#place();
      this.#domObserver = new MutationObserver((records) => {
        if (records.some((record) => record.addedNodes.length > 0)) this.#place();
      });
      this.#domObserver.observe(document.body, {childList: true, subtree: true});

      if (this.#isDesignMode) {
        this.#summary.hidden = false;
        return;
      }

      this.#abortController = new AbortController();
      window.addEventListener(
        'pageshow',
        (event) => {
          if (event.persisted) this.#sync();
        },
        {signal: this.#abortController.signal},
      );

      this.#watchCartRequests();
    }

    disconnectedCallback() {
      this.#abortController?.abort();
      this.#domObserver?.disconnect();
      this.#requestObserver?.disconnect();
      clearTimeout(this.#syncTimeout);
      this.#summary?.remove();

      this.#abortController = null;
      this.#domObserver = null;
      this.#requestObserver = null;
    }

    get #isDesignMode() {
      return this.getAttribute('design-mode') === 'true' || window.Shopify?.designMode === true;
    }

    get #routeRoot() {
      return window.Shopify?.routes?.root ?? '/';
    }

    #watchCartRequests() {
      if (!('PerformanceObserver' in window)) return;

      try {
        this.#requestObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const action = entry.name.match(CartDrawerSummary.#CART_REQUEST)?.[1];
            if (!action || entry.responseStatus >= 400) continue;

            if (action === 'clear') {
              clearTimeout(this.#syncTimeout);
              this.#summary.hidden = true;
            } else {
              this.#scheduleSync();
            }
          }
        });
        this.#requestObserver.observe({type: 'resource'});
      } catch(error) {
        console.error(error);
      }
    }

    #scheduleSync() {
      clearTimeout(this.#syncTimeout);
      this.#syncTimeout = setTimeout(() => this.#sync(), 300);
    }

    async #sync() {
      try {
        const response = await fetch(`${this.#routeRoot}cart.js`, {
          headers: {Accept: 'application/json'},
        });
        if (response.ok) this.#render(await response.json());
      } catch(error) {
        console.error(error);
        
      }
    }

    #render(cart) {
      const discount = cart.total_discount ?? 0;

      this.#priceElement.textContent = this.#format(cart.original_total_price, cart.currency);
      this.#discountElement.textContent = `−${this.#format(discount, cart.currency)}`;
      this.#totalElement.textContent = this.#format(cart.total_price, cart.currency);
      this.#discountRow.hidden = discount <= 0;

      const empty = !(cart.item_count > 0);
      const noDiscount = discount <= 0 && this.#config.hideWithoutDiscount;
      this.#summary.hidden = !this.#isDesignMode && (empty || noDiscount);
    }

    #format(cents, currency) {
      const amount = (cents ?? 0) / 100;

      try {
        if (this.#formatter?.resolvedOptions().currency !== currency) {
          this.#formatter = new Intl.NumberFormat(this.getAttribute('locale') || undefined, {
            style: 'currency',
            currency,
          });
        }
        return this.#formatter.format(amount);
      } catch {
        return `${amount.toFixed(2)} ${currency ?? ''}`.trim();
      }
    }

    #place() {
      if (this.#summary.isConnected) return;

      const container = this.#findContainer();
      if (!container) return;

      if (this.#config.position === 'bottom') {
        container.append(this.#summary);
        return;
      }

      const anchor =
        container.querySelector(`:scope > ${CartDrawerSummary.#TIMER}`) ??
        container.querySelector(`:scope > :is(${CartDrawerSummary.#DRAWER_HEADERS})`);

      if (anchor) {
        anchor.after(this.#summary);
      } else {
        container.prepend(this.#summary);
      }
    }

    #findContainer() {
      const {containerSelector} = this.#config;
      const selectors = containerSelector ? [containerSelector] : CartDrawerSummary.#AUTO_CONTAINERS;

      for (const selector of selectors) {
        try {
          const element = document.querySelector(selector);
          if (element) return element;
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  customElements.define('cart-drawer-summary', CartDrawerSummary);

  function readInteger(raw) {
    const value = Number.parseInt(raw, 10);
    return Number.isNaN(value) ? 0 : value;
  }
})();
