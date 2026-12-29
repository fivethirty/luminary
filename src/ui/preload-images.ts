// Kept so the browser holds on to them.
const images: HTMLImageElement[] = [];

export function preloadImages(sources: Iterable<string>) {
  for (const source of sources) {
    const image = new Image();
    image.src = source;
    images.push(image);
  }
}
