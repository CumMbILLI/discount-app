/**
 * <sale-badge> — "Sale badge" app block.
 *
 * Counts down to the sale's end and removes itself when the time is up. The
 * page may be cached or left open, so the server-side expiry check in the
 * Liquid isn't enough on its own.
 */
(() => {
  'use strict';

  if (customElements.get('sale-badge')) return;

  class SaleBadge extends HTMLElement {
    static #SECOND = 1000;

    #endsAt = 0;
    #timer;
    #intervalId = null;

    connectedCallback() {
      this.#endsAt = Number(this.getAttribute('ends-at')) * SaleBadge.#SECOND;
      this.#timer = this.querySelector('[data-sale-timer]');
      if (!this.#endsAt || !this.#timer) return;

      this.#tick();
      this.#intervalId = window.setInterval(() => this.#tick(), SaleBadge.#SECOND);
    }

    disconnectedCallback() {
      window.clearInterval(this.#intervalId);
      this.#intervalId = null;
    }

    #tick() {
      const left = this.#endsAt - Date.now();
      if (left <= 0) {
        this.remove();
        return;
      }

      const template = this.getAttribute('timer-text') || '[time]';
      this.#timer.textContent = template.replace('[time]', formatDuration(left));
    }
  }

  customElements.define('sale-badge', SaleBadge);

  // 2d 03:12:44, or 03:12:44 for the last day.
  function formatDuration(ms) {
    const total = Math.floor(ms / 1000);
    const days = Math.floor(total / 86400);
    const clock = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
      .map((part) => String(part).padStart(2, '0'))
      .join(':');
    return days > 0 ? `${days}d ${clock}` : clock;
  }
})();
