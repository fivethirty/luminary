// Kept so the browser holds on to them.
const images: HTMLImageElement[] = [];

// Waits for the page to load, so its own pictures come first.
export function preloadImages(sources: Iterable<string>) {
  window.addEventListener('load', () => {
    for (const source of sources) {
      const image = new Image();
      image.src = source;
      images.push(image);
    }
  });
}
