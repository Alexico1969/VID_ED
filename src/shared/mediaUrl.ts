export const MEDIA_SCHEME = 'media';
export const MEDIA_HOST = 'clip';

/** URL the renderer uses to load a probed file's bytes, e.g. for <video src>. */
export function mediaUrl(id: string): string {
  return `${MEDIA_SCHEME}://${MEDIA_HOST}/${encodeURIComponent(id)}`;
}
