/**
 * <cart-drawer-timer> — cart drawer countdown timer (app embed).
 *
 * The element sits in the app embed markup, reads its configuration from
 * attributes and clones the banner from its <template> into the theme's cart
 * drawer. The deadline lives in localStorage, so the countdown survives reloads
 * and page changes. When it passes, the cart is emptied through the Ajax API
 * and the drawer is re-rendered in place. The buyer is never redirected.
 *
 * The cart itself is only fetched when there is no other way to know whether it
 * still has items: the initial count comes from Liquid, `add` means it has
 * items and `clear` means it is empty.
 *
 * The element itself stays outside the drawer: themes replace the drawer markup
 * after every cart change, which would disconnect it over and over.
 */
(() => {
  'use strict';

  if (customElements.get('cart-drawer-timer')) return;

  class CartDrawerTimer extends HTMLElement {
    static #STORAGE_KEY = 'cart-drawer-timer:deadline';
    static #MAX_SECTIONS = 5;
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

    static #memoryDeadline = null;

    #config;
    #banner;
    #timeElement;
    #runningElement;
    #expiredElement;
    #state = null;
    #renderedTime = '';
    #ticker = null;
    #expiring = false;
    #syncTimeout = null;
    #abortController = null;
    #domObserver = null;
    #requestObserver = null;

    connectedCallback() {
      const source = this.querySelector('template')?.content.firstElementChild;
      if (!source) return;

      this.#config = this.#readConfig();

      this.#banner = source.cloneNode(true);
      this.#timeElement = this.#banner.querySelector('[data-cart-drawer-timer-time]');
      this.#runningElement = this.#banner.querySelector('.cart-drawer-timer__running');
      this.#expiredElement = this.#banner.querySelector('.cart-drawer-timer__expired');
      this.#setState('hidden');

      this.#place();
      this.#domObserver = new MutationObserver((records) => {
        if (records.some((record) => record.addedNodes.length > 0)) this.#place();
      });
      this.#domObserver.observe(document.body, {childList: true, subtree: true});

      if (this.#isDesignMode) {
        this.#paint(this.#config.durationMs);
        return;
      }

      this.#abortController = new AbortController();
      window.addEventListener('pageshow', (event) => {
          if (event.persisted) this.#sync();
        },
        {signal: this.#abortController.signal},
      );

      this.#watchCartRequests();
      this.#applyItemCount(Number(this.getAttribute('item-count')));
    }

    disconnectedCallback() {
      this.#abortController?.abort();
      this.#domObserver?.disconnect();
      this.#requestObserver?.disconnect();
      this.#stopTicker();
      clearTimeout(this.#syncTimeout);
      this.#banner?.remove();

      this.#abortController = null;
      this.#domObserver = null;
      this.#requestObserver = null;
      this.#expiring = false;
    }

    get #isDesignMode() {
      return this.getAttribute('design-mode') === 'true' || window.Shopify?.designMode === true;
    }

    get #routeRoot() {
      return window.Shopify?.routes?.root ?? '/';
    }

    #readConfig() {
      const sections = parseSections(this.getAttribute('refresh-sections'));

      return {
        durationMs: readNumber(this.getAttribute('duration-minutes'), 1, 1440, 15) * 60_000,
        warningMs: readNumber(this.getAttribute('warning-seconds'), 0, 86400, 60) * 1000,
        clearCart: this.getAttribute('clear-cart') === 'true',
        containerSelector: (this.getAttribute('container-selector') ?? '').trim(),
        position: this.getAttribute('position') === 'bottom' ? 'bottom' : 'top',
        sections: sections.slice(0, CartDrawerTimer.#MAX_SECTIONS),
        reloadFallback: this.getAttribute('reload-fallback') === 'true',
      };
    }

    #watchCartRequests() {
      if (!('PerformanceObserver' in window)) return;

      try {
        this.#requestObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const action = entry.name.match(CartDrawerTimer.#CART_REQUEST)?.[1];
            if (!action || entry.responseStatus >= 400) continue;

            if (action === 'add') this.#start();
            else if (action === 'clear') this.#stop();
            else this.#scheduleSync();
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
        if (response.ok) this.#applyItemCount((await response.json()).item_count);
      } catch(error) {
        console.error(error);
      }
    }

    #applyItemCount(count) {
      if (count > 0) this.#start();
      else this.#stop();
    }

    #start() {
      if (this.#expiring) return;

      let deadline = CartDrawerTimer.#readDeadline();
      if (deadline === null) {
        deadline = Date.now() + this.#config.durationMs;
        CartDrawerTimer.#writeDeadline(deadline);
      }
      this.#run(deadline);
    }

    #stop() {
      this.#stopTicker();

      CartDrawerTimer.#writeDeadline(null);
      if (this.#state !== 'expired') this.#setState('hidden');
    }

    #run(deadline) {
      this.#stopTicker();

      const tick = () => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          this.#ticker = null;
          this.#expire();
          return;
        }
        this.#paint(remaining);
        this.#ticker = setTimeout(tick, remaining % 1000 || 1000);
      };

      tick();
    }

    async #expire() {
      if (this.#expiring) return;
      this.#expiring = true;
      this.#paint(0);
      CartDrawerTimer.#writeDeadline(null);

      if (!this.#config.clearCart) {
        this.#expiring = false;
        this.#setState('hidden');
        return;
      }

      const present = this.#presentSections();
      const sectionIds = present.map(({section}) => section.id).join(',');
      const cart = await this.#clearCart(sectionIds ? {sections: sectionIds} : {});

      if (present.length > 0) {
        this.#applySections(present, cart?.sections);
      } else if (this.#config.reloadFallback) {
        window.location.reload();
      }

      this.#expiring = false;
      this.#setState('expired');
    }

    async #clearCart(body) {
      try {
        const response = await fetch(`${this.#routeRoot}cart/clear.js`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Accept: 'application/json'},
          body: JSON.stringify(body),
        });
        return response.ok ? await response.json() : null;
      } catch {
        return null;
      }
    }

    #paint(remaining) {
      const time = format(remaining);
      if (time !== this.#renderedTime) {
        this.#renderedTime = time;
        this.#timeElement.textContent = time;
      }
      this.#setState(remaining <= this.#config.warningMs ? 'warning' : 'running');
    }

    #setState(state) {
      if (state === this.#state) return;
      this.#state = state;

      this.#banner.hidden = state === 'hidden';
      this.#banner.classList.toggle('cart-drawer-timer--warning', state === 'warning');
      this.#banner.classList.toggle('cart-drawer-timer--expired', state === 'expired');
      this.#runningElement.hidden = state === 'expired';
      this.#expiredElement.hidden = state !== 'expired';
    }

    #stopTicker() {
      if (this.#ticker === null) return;
      clearTimeout(this.#ticker);
      this.#ticker = null;
    }

    #place() {
      if (this.#banner.isConnected) return;

      const container = this.#findContainer();
      if (!container) return;

      if (this.#config.position === 'bottom') {
        container.append(this.#banner);
        return;
      }

      const header = container.querySelector(CartDrawerTimer.#DRAWER_HEADERS);
      if (header?.parentNode === container) {
        header.after(this.#banner);
      } else {
        container.prepend(this.#banner);
      }
    }

    #findContainer() {
      const {containerSelector} = this.#config;
      const selectors = containerSelector ? [containerSelector] : CartDrawerTimer.#AUTO_CONTAINERS;

      for (const selector of selectors) {
        const element = safeQuery(document, selector);
        if (element) return element;
      }
      return null;
    }

    #presentSections() {
      return this.#config.sections
        .map((section) => ({section, target: safeQuery(document, section.selector)}))
        .filter(({target}) => target);
    }

    #applySections(present, rendered) {
      if (!rendered) return;

      const parser = new DOMParser();
      for (const {section, target} of present) {
        const html = rendered[section.id];
        if (!html || !target.isConnected) continue;

        const doc = parser.parseFromString(html, 'text/html');
        const source = safeQuery(doc, section.selector) ?? doc.querySelector('.shopify-section');
        if (source) target.innerHTML = source.innerHTML;
      }

      for (const drawer of document.querySelectorAll('cart-drawer')) {
        drawer.classList.add('is-empty');
      }
    }

    static #readDeadline() {
      try {
        const value = Number(localStorage.getItem(CartDrawerTimer.#STORAGE_KEY));
        return Number.isFinite(value) && value > 0 ? value : null;
      } catch {
        return CartDrawerTimer.#memoryDeadline;
      }
    }

    static #writeDeadline(value) {
      CartDrawerTimer.#memoryDeadline = value;
      try {
        if (value === null) localStorage.removeItem(CartDrawerTimer.#STORAGE_KEY);
        else localStorage.setItem(CartDrawerTimer.#STORAGE_KEY, String(value));
      } catch(error) {
        console.error(error);
      }
    }
  }

  customElements.define('cart-drawer-timer', CartDrawerTimer);

  function parseSections(raw) {
    return (raw ?? '')
      .split(',')
      .map((pair) => {
        const separator = pair.indexOf(':');
        if (separator <= 0) return null;
        const id = pair.slice(0, separator).trim();
        const selector = pair.slice(separator + 1).trim();
        return id && selector ? {id, selector} : null;
      })
      .filter(Boolean);
  }

  function safeQuery(root, selector) {
    try {
      return root.querySelector(selector);
    } catch {
      return null;
    }
  }

  function pad(part) {
    return String(part).padStart(2, '0');
  }

  function format(milliseconds) {
    const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  }

  function readNumber(raw, min, max, fallback) {
    const value = Number.parseInt(raw, 10);
    if (Number.isNaN(value)) return fallback;
    return Math.min(Math.max(value, min), max);
  }
})();
