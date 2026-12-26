(() => {
  const root = document.documentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const animations = [];
  const listeners = new AbortController();
  let watchdog;
  let startFrame;
  let fontDeadline;
  let assetDeadline;
  let resolved = false;

  const resolve = () => {
    if (resolved) return;
    resolved = true;
    root.dataset.opening = 'resolved';
    window.clearTimeout(watchdog);
    window.clearTimeout(fontDeadline);
    window.clearTimeout(assetDeadline);
    window.cancelAnimationFrame(startFrame);
    listeners.abort();
    animations.forEach((animation) => animation.cancel());
  };

  try {
    const navigation = performance.getEntriesByType('navigation')[0];
    // Deliberately not gated by sessionStorage: a normal full refresh should replay the opening.
    if (reducedMotion.matches || document.hidden || location.hash ||
        navigation?.type === 'back_forward' || !Element.prototype.animate ||
        !window.SVGMaskElement || !CSS.supports('mask-image', 'url("/brand/lythaus-v1/lythaus-wordmark-white.5ba0451347e2.svg")') ||
        !CSS.supports('color', 'color-mix(in srgb, currentColor 50%, transparent)')) return;

    root.dataset.opening = 'armed';
    watchdog = window.setTimeout(resolve, 2500);

    const options = { capture: true, passive: true, signal: listeners.signal };
    for (const name of ['pointerdown', 'keydown', 'scroll', 'touchstart', 'focusin', 'resize', 'pagehide']) {
      window.addEventListener(name, resolve, options);
    }
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) resolve();
    }, options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) resolve();
    }, options);
    reducedMotion.addEventListener('change', resolve, { signal: listeners.signal });

    const start = () => {
      if (resolved) return;
      if (window.scrollY > 0 || reducedMotion.matches || document.hidden) return resolve();
      try {
        const scene = document.querySelector('.wordmark-scene');
        if (!scene) return resolve();
        const finishAt = window.playLythausWordmark(scene, animations);
        root.dataset.opening = 'playing';
        window.clearTimeout(watchdog);
        watchdog = window.setTimeout(resolve, finishAt + 300);
        Promise.all(animations.map((animation) => animation.finished)).then(resolve, resolve);
      } catch {
        resolve();
      }
    };
    const schedule = () => {
      const fontReady = document.fonts?.ready ?? Promise.resolve();
      const deadline = new Promise((resolveDeadline) => {
        fontDeadline = window.setTimeout(resolveDeadline, 300);
      });
      const assetReady = new Promise((resolveAsset) => {
        const source = document.querySelector('#wordmark-material')?.getAttribute('href');
        if (!source) return resolveAsset(false);
        const image = new Image();
        const finish = (ready) => {
          window.clearTimeout(assetDeadline);
          image.onload = null;
          image.onerror = null;
          resolveAsset(ready);
        };
        image.onload = () => finish(image.naturalWidth > 0 && image.naturalHeight > 0);
        image.onerror = () => finish(false);
        assetDeadline = window.setTimeout(() => finish(false), 1200);
        image.src = source;
      });
      Promise.all([Promise.race([fontReady, deadline]), assetReady]).then(([, ready]) => {
        window.clearTimeout(fontDeadline);
        if (!ready) return resolve();
        if (!resolved) startFrame = window.requestAnimationFrame(start);
      }, resolve);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', schedule, { once: true, signal: listeners.signal });
    } else {
      schedule();
    }
  } catch {
    resolve();
  }
})();
