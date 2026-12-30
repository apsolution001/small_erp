/** Plays the moving picture of a feature block when it comes into view, and again on hover. */
export function startPreviews(previews: Iterable<HTMLElement>): void {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute('data-playing', '');
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.4 },
  );
  for (const preview of previews) {
    observer.observe(preview);
    preview.parentElement?.addEventListener('pointerenter', () => {
      replay(preview);
    });
  }
}

/** Only from the start, and only once the last run is over: a restart half way looks broken. */
function replay(preview: HTMLElement): void {
  const animations = preview.getAnimations({ subtree: true });
  if (animations.some((animation) => animation.playState !== 'finished')) return;
  for (const animation of animations) {
    animation.currentTime = 0;
    animation.play();
  }
}
