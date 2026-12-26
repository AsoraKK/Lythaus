(() => {
  const overlay = document.getElementById('lythaus-startup');
  if (!overlay) return;
  overlay.hidden = false;
  const status = overlay.querySelector('[role="status"]');
  const retry = overlay.querySelector('button');
  const views = new Map();
  let finished = false;
  let deferred = false;
  let failed = false;
  let pageHidden = false;
  let revealSettled = false;
  const wordmark = overlay.querySelector('.startup-wordmark');
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const animations = [];
  let pending;
  let scene;
  const stopLight = () => {
    pending?.abort();
    pending = null;
    animations.splice(0).forEach(animation => animation.cancel());
    wordmark?.classList.remove('is-opening');
    delete overlay.dataset.light;
  };
  const startLight = () => {
    try {
      window.playLythausWordmark(scene, animations);
      for (const animation of [...animations]) {
        const effect = animation.effect;
        const frames = effect.getKeyframes();
        if (effect.target.closest('mask')) {
          if (revealSettled) {
            effect.target.style.transform = frames.at(-1).transform;
            animation.cancel();
            animations.splice(animations.indexOf(animation), 1);
          }
          continue;
        }
        const { delay, duration } = effect.getTiming();
        const period = 3000;
        effect.setKeyframes([
          { ...frames[0], offset: 0 },
          ...frames.map(frame => ({ ...frame, offset: (delay + frame.offset * duration) / period })),
          { ...frames.at(-1), offset: 1 },
        ]);
        effect.updateTiming({ delay: 0, duration: period, iterations: Infinity });
      }
      overlay.dataset.light = 'playing';
    } catch {
      stopLight();
    }
  };
  const loadScene = async () => {
    const controller = new AbortController();
    pending = controller;
    if (!revealSettled) wordmark.classList.add('is-opening');
    const deadline = window.setTimeout(() => {
      if (pending === controller) stopLight();
    }, 1200);
    try {
      const [source] = await Promise.all([
        fetch('wordmark-scene.svg', { signal: controller.signal }).then(response => response.ok ? response.text() : null),
        window.playLythausWordmark || import('./wordmark-light.js'),
      ]);
      if (controller.signal.aborted || !source) return;
      const svg = new DOMParser().parseFromString(source, 'image/svg+xml');
      if (!svg.documentElement.matches('svg.wordmark-scene')) return;
      const node = document.importNode(svg.documentElement, true);
      const material = wordmark.querySelector('.approved-brand-art').cloneNode(true);
      material.id = 'wordmark-material';
      material.removeAttribute('class');
      material.setAttribute('width', '1000');
      material.setAttribute('height', '166');
      node.querySelector('#wordmark-material').replaceWith(material);
      wordmark.append(node);
      scene = node;
      syncLight();
    } catch {
      // The inline wordmark remains available if either optional asset fails.
    } finally {
      window.clearTimeout(deadline);
      if (pending === controller) {
        pending = null;
        wordmark.classList.remove('is-opening');
      }
    }
  };
  const syncLight = () => {
    if (finished || failed) return stopLight();
    if (motion.matches) {
      revealSettled = true;
      wordmark.classList.add('is-revealed');
      return stopLight();
    }
    if (document.hidden || pageHidden) {
      animations.forEach(animation => { if (animation.playState === 'running') animation.pause(); });
    } else if (!scene) {
      if (!pending) loadScene();
    } else if (!animations.length) startLight();
    else animations.forEach(animation => { if (animation.playState === 'paused') animation.play(); });
  };
  const onPageHide = () => { pageHidden = true; syncLight(); };
  const onPageShow = () => { pageHidden = false; syncLight(); };
  window.lythausStartupDeferred = () => { deferred = true; };
  const onFirstFrame = () => {
    if (!deferred) window.lythausStartupReady();
  };
  window.addEventListener('flutter-first-frame', onFirstFrame);
  const blockViews = () => {
    if (!overlay.isConnected) return window.lythausStartupReady();
    for (const view of document.querySelectorAll('flutter-view')) {
      if (!views.has(view)) views.set(view, view.inert);
      view.inert = true;
    }
  };
  const observer = new MutationObserver(blockViews);
  observer.observe(document.body, { childList: true, subtree: true });
  blockViews();
  const offerRetry = (message) => {
    if (finished) return;
    status.textContent = message;
    status.dataset.visible = '';
    retry.hidden = false;
  };
  const timer = setTimeout(() => offerRetry('Lythaus is taking longer to open. You can wait or try again.'), 30000);
  const onError = (event) => {
    if (event.target instanceof HTMLScriptElement &&
        /\/(?:flutter_bootstrap|main\.dart)(?:\.[a-f0-9]{16})?\.js(?:\?|$)/.test(event.target.src)) {
      window.lythausStartupFailed();
    }
  };
  window.addEventListener('error', onError, true);
  retry.addEventListener('click', () => window.location.reload());
  window.lythausStartupFailed = () => {
    failed = true;
    stopLight();
    clearTimeout(timer);
    offerRetry('Lythaus could not open. Please try again.');
  };
  window.lythausStartupReady = () => {
    if (finished) return;
    finished = true;
    stopLight();
    document.removeEventListener('visibilitychange', syncLight);
    motion?.removeEventListener?.('change', syncLight);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    clearTimeout(timer);
    window.removeEventListener('error', onError, true);
    window.removeEventListener('flutter-first-frame', onFirstFrame);
    observer.disconnect();
    overlay.remove();
    for (const [view, inert] of views) view.inert = inert;
    views.clear();
  };

  if (!wordmark || !motion?.addEventListener || !window.SVGMaskElement ||
      !Element.prototype.animate || !window.AbortController || !CSS.supports('mask-image', 'url("#wordmark-contours")')) return;
  document.addEventListener('visibilitychange', syncLight);
  motion.addEventListener('change', syncLight);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  syncLight();
})();
