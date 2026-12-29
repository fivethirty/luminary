// Kept so the browser holds on to them, and a card built later has its artwork
// from the first frame.
const images: HTMLImageElement[] = [];

/** Fetches artwork up front, so it does not pop in when a card first needs it. */
export function preloadImages(sources: Iterable<string>) {
  for (const source of sources) {
    const image = new Image();
    image.src = source;
    images.push(image);
  }
}
