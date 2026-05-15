/*!
 * scrolling.js — lightweight scroll observer for Shopify themes
 *
 * Copyright (c) 2026 PRAESENS
 * Released under the MIT License.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

/**
 * scrolling.js
 * ============
 *
 * A single requestAnimationFrame loop that tracks the scroll position and
 * observes every element marked with `.js-scroll`. On each frame it:
 *
 *   1. Computes a map of boolean states for the element (e.g. `isInView`).
 *   2. Diffs the new states against the previous frame.
 *   3. Toggles a CSS class for every state that changed — the class name is the
 *      camelCase state key converted to kebab-case (`isInView` → `is-in-view`).
 *   4. Fires any callback registered via `data-callback="<name>"` on the element.
 *
 * It also maintains two helper classes on `<body>`:
 *
 *   - `scrolling-up`  — present while the user is scrolling upward.
 *   - `scrolled`      — present whenever `scrollY > 0`.
 *
 * The module is self-initialising. After the DOM is ready it exposes the public
 * API as `window.scrolling`.
 *
 *
 * Markup
 * ------
 *
 *     <section class="js-scroll" data-callback="parallax" data-no-states>
 *       …
 *     </section>
 *
 *   - `data-callback="<name>"`  Run the callback registered under `<name>`.
 *   - `data-no-states`           Skip class toggling for the element (callbacks
 *                                still fire). Useful when an element only needs
 *                                the callback hook.
 *
 *
 * JavaScript
 * ----------
 *
 *     window.scrolling.addCallback('parallax', (cache, scrollY) => {
 *       cache.el.style.transform = `translateY(${scrollY * 0.2}px)`;
 *     }, true);
 *
 *   - `cache`   The element's cached layout values: `{ el, top, left, height,
 *               callback, canRender, states }`.
 *   - `scrollY` The current scroll position.
 *
 *   When the third argument is `true` the callback runs every frame the page is
 *   scrolling, otherwise it only runs while the element is in view.
 *
 *
 * Public API (exposed on `window.scrolling`)
 * ------------------------------------------
 *
 *   - `init()`                    Start the rAF loop and register listeners.
 *   - `destroy()`                 Stop the rAF loop and clean up listeners.
 *   - `enable()` / `disable()`    Temporarily pause/resume frame rendering.
 *   - `addCallback(name, fn, always = false)`
 *   - `rebuildCache()`            Re-query the DOM and recompute layout values.
 *                                 Call this after a section is re-rendered.
 *   - `buildCache()` / `indexElements()`
 *                                 Lower-level cache helpers.
 *   - `getScrollY()`              Current `window.scrollY`.
 *   - `getWindowHeight()` / `getWindowWidth()`
 *
 *
 * Shopify integration notes
 * -------------------------
 *
 * - Load this file directly from the theme:
 *
 *       <script src="{{ 'scrolling.js' | asset_url }}" defer></script>
 *
 *   The module waits for `DOMContentLoaded` before initialising, so `defer` is
 *   the safest placement.
 *
 * - Section reload: when Shopify's theme editor re-renders a section, listen
 *   for `shopify:section:load` and call `window.scrolling.rebuildCache()` so
 *   the new DOM nodes are picked up.
 *
 * - The library does not animate anything by itself. Pair it with CSS
 *   transitions/keyframes and respect `prefers-reduced-motion: reduce` in your
 *   stylesheet:
 *
 *       .js-scroll.is-in-view { opacity: 1; transform: none; }
 *       @media (prefers-reduced-motion: reduce) {
 *         .js-scroll { transition: none; }
 *       }
 */

(function (window, document) {
  'use strict';

  // --------------------------------------------------------------------------
  // Utilities
  // --------------------------------------------------------------------------

  /** Convert `camelCase` to `kebab-case` (`isInView` → `is-in-view`). */
  function camelToDash(value) {
    return value.replace(/([A-Z])/g, '-$1').toLowerCase();
  }

  /** requestAnimationFrame shim with vendor fallbacks. */
  var requestAnimFrame = window.requestAnimationFrame
    || window.webkitRequestAnimationFrame
    || window.mozRequestAnimationFrame
    || function (cb) { return window.setTimeout(cb, 1000 / 60); };

  // --------------------------------------------------------------------------
  // Internal state
  // --------------------------------------------------------------------------

  /** CSS selector identifying observed elements. */
  var SELECTOR_ELEMENTS = '.js-scroll';

  /** Debounce window for the resize handler, in ms. */
  var RESIZE_DEBOUNCE = 100;

  var moduleState = {
    isDisabled: false,
    resizeTimeout: null,
  };

  var cache = [];
  var elements;
  var scrollTop = 0;
  var previousScrollTop = 0;
  var windowHeight = 0;
  var windowWidth = 0;

  var isActive = false;
  var scrollingUp = false;
  var scrolled = false;

  // Callbacks registered against `data-callback` values.
  // `callbacks`        — fired only while the element is in view.
  // `alwaysCallbacks`  — fired every frame the element is on the page.
  var callbacks = {};
  var alwaysCallbacks = {};

  // --------------------------------------------------------------------------
  // Cache management
  // --------------------------------------------------------------------------

  /** Re-query the DOM for tracked elements. */
  function indexElements() {
    elements = document.querySelectorAll(SELECTOR_ELEMENTS);
  }

  /**
   * Compute the cache entry for a single element. The cache stores layout
   * values that are expensive to read on every frame.
   */
  function saveElementCache(el) {
    var boundingRect = el.getBoundingClientRect();
    var currentScrollTop = window.scrollY || window.pageYOffset;
    var callback = el.getAttribute('data-callback') || false;
    var canRender = el.getAttribute('data-no-states') !== 'true';

    return {
      el: el,
      callback: callback,
      canRender: canRender,
      top: boundingRect.top + currentScrollTop,
      left: boundingRect.left,
      height: el.offsetHeight,
    };
  }

  /** Rebuild the cache from the current element list. */
  function buildCache() {
    cache = Array.prototype.map.call(elements || [], saveElementCache);
  }

  /**
   * Re-query the DOM and recompute every cached element. Call this after
   * dynamically inserting or replacing observed nodes (e.g. on Shopify's
   * `shopify:section:load` event).
   */
  function rebuildCache() {
    indexElements();
    buildCache();
  }

  // --------------------------------------------------------------------------
  // Public callback registry
  // --------------------------------------------------------------------------

  /**
   * Register a callback by name.
   *
   * @param {string}   name              Value used in `data-callback` markup.
   * @param {Function} fn                Receives `(elementCache, scrollTop)`.
   *                                     May return a replacement cache object
   *                                     to update the stored entry.
   * @param {boolean}  [always=false]    If true, fires every frame the element
   *                                     is on the page; if false (default), only
   *                                     while the element is in view.
   */
  function addCallback(name, fn, always) {
    if (always === true) {
      alwaysCallbacks[name] = fn;
    } else {
      callbacks[name] = fn;
    }
  }

  // --------------------------------------------------------------------------
  // Per-frame rendering
  // --------------------------------------------------------------------------

  /**
   * Compute the boolean state map for a cached element. Extend this when you
   * need new states (e.g. `isAboveFold`) — the rendering pipeline will turn
   * each key into a class automatically.
   */
  function computeStates(elCache) {
    var isInView = (scrollTop + windowHeight > elCache.top)
      && (scrollTop < elCache.top + elCache.height);

    return {
      isInView: isInView,
    };
  }

  /**
   * Run a registered callback for the element, if one is configured. Callbacks
   * may return a replacement cache, which the loop will then store.
   */
  function triggerElementCallback(elCache, always) {
    var output = elCache;
    if (!elCache.callback) return output;

    if (always && elCache.callback in alwaysCallbacks) {
      output = alwaysCallbacks[elCache.callback](elCache, scrollTop) || output;
    } else if (!always && elCache.callback in callbacks) {
      output = callbacks[elCache.callback](elCache, scrollTop) || output;
    }
    return output;
  }

  /**
   * Diff the new state map against the previous one and toggle classes for
   * every state that changed. Performs no work for unchanged states so we
   * avoid touching the DOM unnecessarily.
   */
  function diffRenderStates(elCache, states, oldStates) {
    Object.keys(states).forEach(function (key) {
      var next = states[key];
      var previous = oldStates ? oldStates[key] : undefined;
      if (next === previous) return;
      var className = camelToDash(key);
      if (next) {
        elCache.el.classList.add(className);
      } else {
        elCache.el.classList.remove(className);
      }
    });
  }

  /** Render a single element for one frame. */
  function renderElement(previousCache) {
    var elCache = previousCache;
    var states = computeStates(elCache);

    if (states.isInView) {
      elCache = triggerElementCallback(elCache, false) || elCache;
    }

    if (elCache.canRender) {
      diffRenderStates(elCache, states, elCache.states);
    }

    elCache = triggerElementCallback(elCache, true) || elCache;
    elCache.states = states;
    return elCache;
  }

  /** Maintain `scrolling-up` and `scrolled` classes on `<body>`. */
  function onScrollHooks() {
    if (previousScrollTop > scrollTop && !scrollingUp && scrollTop > 0) {
      document.body.classList.add('scrolling-up');
      scrollingUp = true;
    } else if ((previousScrollTop < scrollTop) && scrollingUp) {
      document.body.classList.remove('scrolling-up');
      scrollingUp = false;
    }

    if (scrollTop > 0 && !scrolled) {
      document.body.classList.add('scrolled');
      scrolled = true;
    } else if (scrollTop === 0 && scrolled) {
      document.body.classList.remove('scrolled');
      scrolled = false;
    }
    previousScrollTop = scrollTop;
  }

  /** Per-frame entry point — short-circuits when the module is disabled. */
  function render() {
    if (moduleState.isDisabled) return false;
    scrollTop = window.scrollY || window.pageYOffset;
    cache = cache.map(renderElement);
    onScrollHooks();
    return true;
  }

  /** rAF loop body. */
  function onFrame() {
    if (!isActive) return false;
    render();
    requestAnimFrame(onFrame);
    return true;
  }

  // --------------------------------------------------------------------------
  // Viewport handling
  // --------------------------------------------------------------------------

  function cacheWindowSize() {
    windowHeight = window.innerHeight
      || document.documentElement.clientHeight
      || document.body.clientHeight;
    windowWidth = window.innerWidth
      || document.documentElement.clientWidth
      || document.body.clientWidth;
  }

  function cacheOnResize() {
    cacheWindowSize();
    buildCache();
  }

  /** Debounced resize handler — the actual work happens inside a rAF callback. */
  function onResize() {
    clearTimeout(moduleState.resizeTimeout);
    moduleState.resizeTimeout = setTimeout(function () {
      requestAnimFrame(cacheOnResize);
    }, RESIZE_DEBOUNCE);
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  /** Start the rAF loop and attach listeners. */
  function init() {
    if (isActive) return;
    isActive = true;
    indexElements();
    cacheWindowSize();
    buildCache();
    onFrame();
    window.addEventListener('resize', onResize);
  }

  /** Stop the rAF loop and remove listeners. Cached references are released. */
  function destroy() {
    isActive = false;
    window.removeEventListener('resize', onResize);
    elements = null;
  }

  // --------------------------------------------------------------------------
  // Read-only accessors
  // --------------------------------------------------------------------------

  function getWindowHeight() { return windowHeight; }
  function getWindowWidth()  { return windowWidth; }
  function getScrollY()      { return scrollTop; }

  // --------------------------------------------------------------------------
  // Pause / resume
  // --------------------------------------------------------------------------

  function disable() { moduleState.isDisabled = true; }
  function enable()  { moduleState.isDisabled = false; }

  // --------------------------------------------------------------------------
  // Public API + auto-init
  // --------------------------------------------------------------------------

  var scrolling = {
    addCallback: addCallback,
    buildCache: buildCache,
    destroy: destroy,
    disable: disable,
    enable: enable,
    indexElements: indexElements,
    init: init,
    getScrollY: getScrollY,
    getWindowHeight: getWindowHeight,
    getWindowWidth: getWindowWidth,
    rebuildCache: rebuildCache,
  };

  window.scrolling = scrolling;

  // Defer initialisation until the DOM is ready so the initial cache picks up
  // every element that will be observed.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}(window, document));
