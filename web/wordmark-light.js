window.playLythausWordmark = (scene, animations) => {
  const delay = 120;
  const duration = 1080;
  const settle = 120;
  const animate = (element, frames, length = duration) => {
    animations.push(element.animate(frames, { duration: length, delay, fill: 'both' }));
  };

  // The artwork occupies x=201…799 in the 1000-unit viewport. Spend most
  // of the pass on the letters and accelerate through the empty margins.
  const passage = Array.from({ length: 61 }, (_, index) => {
    const offset = index / 60;
    const angle = (offset - 0.5) * 2.12;
    return { offset, x: 500 + 580 * Math.tan(angle) / Math.tan(1.06) };
  });
  const positions = passage.map(({ offset, x }) => ({ offset, transform: `translateX(${x}px)` }));
  for (const element of scene.querySelectorAll('[data-light-position]')) {
    animate(element, positions);
  }
  animate(scene.querySelector('[data-light-projection]'), passage.map(({ offset, x }) => ({
    offset, transform: `translate(500px, 80px) scaleX(${x - 500})`,
  })));
  animate(scene.querySelector('[data-light-energy]'), [
    { offset: 0, opacity: 0 },
    { offset: 0.13, opacity: 0.82 },
    { offset: 0.27, opacity: 0.94 },
    { offset: 0.46, opacity: 1 },
    { offset: 0.64, opacity: 0.96 },
    { offset: 0.76, opacity: 0.82 },
    { offset: 0.9, opacity: 0.12 },
    { offset: 1, opacity: 0 },
  ], duration + settle);
  animate(scene.querySelector('[data-light-core]'), [
    { offset: 0, opacity: 0 },
    { offset: 0.08, opacity: 1 },
    { offset: 0.36, opacity: 0.65 },
    { offset: 0.52, opacity: 0 },
    { offset: 1, opacity: 0 },
  ]);
  const start = document.timeline.currentTime ?? performance.now();
  for (const animation of animations) animation.startTime = start;
  return delay + duration + settle;
};
