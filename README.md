# scrolling.js

  A lightweight scroll observer for Shopify themes (and any other site).

  A single `requestAnimationFrame` loop tracks the scroll position and observes every element marked with `.js-scroll`. On each frame it:

  1. Computes a map of boolean states for the element (e.g. `isInView`).
  2. Diffs the new states against the previous frame.
  3. Toggles a CSS class for every state that changed — the class name is the camelCase state key converted to kebab-case (`isInView` → `is-in-view`).
  4. Fires any callback registered via `data-callback="<name>"` on the element.

  It also maintains two helper classes on `<body>`:

  - `scrolling-up` — present while the user is scrolling upward.
  - `scrolled` — present whenever `scrollY > 0`.

  The module is self-initialising. After the DOM is ready it exposes the public API as `window.scrolling`.

  ---
  
  ## Installation

  Drop `scrolling.js` into your theme's `assets/` folder and load it from `theme.liquid`:

  ```liquid
  <script src="{{ 'scrolling.js' | asset_url }}" defer></script>
  ```
  
  `defer` is the safest placement — the module waits for `DOMContentLoaded` before initialising either way, but `defer` keeps script execution off the critical path.

  ---
  
  ## Usage

  ### Markup

  ```html
  <section class="js-scroll" data-callback="parallax" data-no-states>
    …
  </section>
  ```

  | Attribute              | Purpose                                                                                        |
  | ---------------------- | ---------------------------------------------------------------------------------------------- |
  | `class="js-scroll"`    | Opt the element into the loop.                                                                 |
  | `data-callback="name"` | Run the callback registered under `name` (see [Callbacks](#callbacks)).                        |
  | `data-no-states`       | Skip class toggling for this element. Callbacks still fire — useful for callback-only hookups. |

  ### CSS

  The library does not animate anything by itself. Pair it with CSS transitions/keyframes and respect `prefers-reduced-motion`:

  ```css
  .js-scroll {
    opacity: 0;
    transform: translateY(24px);
    transition: opacity 600ms ease, transform 600ms ease;
  }

  .js-scroll.is-in-view {
    opacity: 1;
    transform: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .js-scroll {
      transition: none;
    }
  }
  ```

  ### Callbacks

  ```js
  window.scrolling.addCallback('parallax', (cache, scrollY) => {
    cache.el.style.transform = `translateY(${scrollY * 0.2}px)`;
  }, true);
  ```
  
  | Argument  | Description                                                                                                              |
  | --------- | ------------------------------------------------------------------------------------------------------------------------ |
  | `cache`   | The element's cached layout values: `{ el, top, left, height, callback, canRender, states }`. May be returned to replace the stored entry. |
  | `scrollY` | The current scroll position.                                                                                             |

  When the third argument is `true` the callback runs every frame the element is on the page. Omit it (or pass `false`) and the callback only runs while the element is in
  view.

  ---

  ## Public API

  All methods are available on `window.scrolling`.

  | Method                                       | Description                                                                                |
  | -------------------------------------------- | ------------------------------------------------------------------------------------------ |
  | `init()`                                     | Start the rAF loop and register listeners. Idempotent.                                     |
  | `destroy()`                                  | Stop the loop and remove listeners.                                                        |
  | `enable()` / `disable()`                     | Temporarily pause/resume frame rendering without tearing down listeners.                   |
  | `addCallback(name, fn, always = false)`      | Register a callback. See [Callbacks](#callbacks).                                          |
  | `rebuildCache()`                             | Re-query the DOM and recompute every cached element. Call after dynamic DOM changes.       |
  | `buildCache()` / `indexElements()`           | Lower-level cache helpers — most callers only need `rebuildCache()`.                       |
  | `getScrollY()`                               | Current `window.scrollY`.                                                                  |
  | `getWindowHeight()` / `getWindowWidth()`     | Cached viewport dimensions, refreshed on resize.                                           |

  ---

  ## Shopify integration notes
  
  - **Loading:** prefer the `defer` script tag above. The module is a classic script (no ES modules), so no `type="module"` is needed.
  - **Theme editor:** when Shopify re-renders a section in the customiser, listen for `shopify:section:load` and call `window.scrolling.rebuildCache()` so the new DOM nodes
  are picked up:

    ```js
    document.addEventListener('shopify:section:load', () => {
      window.scrolling.rebuildCache();
    });
    ```
  
  - **Accessibility:** always pair animation classes with a `prefers-reduced-motion: reduce` override. The library does not opt out of animations on the user's behalf — that's
   the stylesheet's job.

  ---

  ## Extending

  Add a new state by extending `computeStates()` inside the module. Any boolean you return is automatically:

  - Diffed against the previous frame.
  - Reflected as a kebab-case class on the element (`isAboveFold` → `is-above-fold`).

  ```js
  function computeStates(elCache) {
    return {
      isInView: (scrollTop + windowHeight > elCache.top)
                && (scrollTop < elCache.top + elCache.height),
      isAboveFold: elCache.top < windowHeight,
    };
  }
  ```
  
  No other change is required — the rendering pipeline picks the new state up automatically.

  ---
  
  ## License

  MIT © 2026 PRAESENS. See [`LICENSE`](./LICENSE).

  Drop that into the public repo as README.md. I left a separate LICENSE file as a TODO since you'll want the canonical MIT text in its own file alongside the in-file header —
   let me know if you want me to generate that too.
