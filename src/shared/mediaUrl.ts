export const MEDIA_SCHEME = 'media';
export const MEDIA_HOST = 'clip';
export const PROXY_HOST = 'proxy';

/** URL the renderer uses to load a probed file's bytes (or its proxy), e.g. for <video src>. */
export function mediaUrl(id: string, opts: { proxy?: boolean } = {}): string {
  return `${MEDIA_SCHEME}://${opts.proxy ? PROXY_HOST : MEDIA_HOST}/${encodeURIComponent(id)}`;
}
