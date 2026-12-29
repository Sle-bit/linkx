import { VideoBlock } from './types';

export type MediaKind = 'image' | 'gif' | 'video' | 'youtube';

export function escapeMediaAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function sanitizeMediaUrl(url: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('data:video/') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  return '';
}

export function normalizeUserUrl(url: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('#') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('tel:') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./')
  ) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:')) {
    return '';
  }
  // Auto-prefix bare domain/path links pasted by users (e.g. "lin.ee/abc123", "fb.com/shop")
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return '';
}

export function getYoutubeEmbedUrl(url: string): string | null {
  const trimmed = String(url || '').trim();
  if (!trimmed) return null;

  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtube\.com\/watch\?.*&v=)([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
  ];

  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match && match[1]) {
      return `https://www.youtube.com/embed/${match[1]}?rel=0&playsinline=1`;
    }
  }
  return null;
}

export function detectMediaKind(
  url: string,
  explicitType?: VideoBlock['mediaType']
): MediaKind {
  const clean = String(url || '').trim();
  const lower = clean.toLowerCase();

  if (explicitType === 'image') return 'image';
  if (explicitType === 'gif') return 'gif';
  if (explicitType === 'video') {
    return getYoutubeEmbedUrl(clean) ? 'youtube' : 'video';
  }

  if (getYoutubeEmbedUrl(clean)) return 'youtube';
  if (lower.startsWith('data:video/')) return 'video';
  const pathPart = lower.split(/[?#]/)[0];
  if (/\.(mp4|webm|mov|m4v|ogg|ogv)$/.test(pathPart)) return 'video';
  if (lower.startsWith('data:image/gif') || /\.gif$/.test(pathPart)) return 'gif';
  return 'image';
}

export function getMediaAspectClassAndStyle(
  aspectRatio: VideoBlock['aspectRatio'] = 'auto',
  kind: MediaKind
): { wrapperClass: string; wrapperStyle: string; mediaClass: string } {
  const effectiveRatio =
    aspectRatio && aspectRatio !== 'auto'
      ? aspectRatio
      : kind === 'youtube'
        ? '16/9'
        : 'auto';

  if (effectiveRatio === 'auto') {
    return {
      wrapperClass: 'relative w-full overflow-hidden',
      wrapperStyle: '',
      mediaClass: 'w-full h-auto block max-w-full',
    };
  }

  return {
    wrapperClass: 'relative w-full overflow-hidden',
    wrapperStyle: `aspect-ratio: ${effectiveRatio};`,
    mediaClass: 'w-full h-full block',
  };
}

export interface InlineMediaOptions {
  url: string;
  alt?: string;
  mediaType?: VideoBlock['mediaType'];
  aspectRatio?: VideoBlock['aspectRatio'];
  objectFit?: VideoBlock['objectFit'];
  posterImage?: string;
  autoplay?: boolean;
  loop?: boolean;
  muted?: boolean;
  controls?: boolean;
  rounded?: boolean;
  surfaceColor?: string;
  borderColor?: string;
  mutedColor?: string;
  emptyText?: string;
  maxHeightClass?: string;
}

export function renderInlineMedia(options: InlineMediaOptions): string {
  const safeUrl = sanitizeMediaUrl(options.url || '');
  const kind = detectMediaKind(safeUrl, options.mediaType);
  const fitClass = options.objectFit === 'cover' ? 'object-cover' : 'object-contain';
  const roundedClass = options.rounded === false ? '' : 'rounded-2xl';
  const { wrapperClass, wrapperStyle, mediaClass } = getMediaAspectClassAndStyle(
    options.aspectRatio,
    kind
  );
  const poster = sanitizeMediaUrl(options.posterImage || '');

  const autoplayAttr = options.autoplay !== false ? 'autoplay' : '';
  const loopAttr = options.loop !== false ? 'loop' : '';
  const mutedAttr = options.muted !== false ? 'muted' : '';
  const controlsAttr = options.controls !== false ? 'controls' : '';
  const maxHeight = options.maxHeightClass ? ` ${options.maxHeightClass}` : '';

  let innerHtml = '';
  if (!safeUrl) {
    innerHtml = `
      <div class="w-full py-10 px-4 flex flex-col items-center justify-center gap-2 text-center" style="color: ${options.mutedColor || '#a89c9c'};">
        <i class="fa-solid fa-photo-film text-2xl opacity-60"></i>
        <p class="text-xs">${escapeMediaAttr(options.emptyText || 'วางลิงก์หรืออัปโหลดรูปภาพ / GIF / วิดีโอ (รองรับทุกขนาด)')}</p>
      </div>
    `;
  } else if (kind === 'youtube') {
    const embedUrl = getYoutubeEmbedUrl(safeUrl);
    innerHtml = `
      <iframe
        src="${escapeMediaAttr(embedUrl || '')}"
        title="${escapeMediaAttr(options.alt || 'Embedded Video')}"
        class="w-full h-full border-0 block"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen
        loading="lazy"
      ></iframe>
    `;
  } else if (kind === 'video') {
    innerHtml = `
      <video
        src="${escapeMediaAttr(safeUrl)}"
        ${poster ? `poster="${escapeMediaAttr(poster)}"` : ''}
        class="${mediaClass} ${fitClass}${maxHeight}"
        playsinline
        ${autoplayAttr}
        ${loopAttr}
        ${mutedAttr}
        ${controlsAttr}
        preload="metadata"
      ></video>
    `;
  } else {
    innerHtml = `
      <img
        src="${escapeMediaAttr(safeUrl)}"
        alt="${escapeMediaAttr(options.alt || 'Media')}"
        referrerpolicy="no-referrer"
        class="${mediaClass} ${fitClass}${maxHeight}"
        loading="lazy"
      />
    `;
  }

  return `
    <div class="${wrapperClass} ${roundedClass} shadow-lg" style="background-color: ${options.surfaceColor || 'transparent'}; ${options.borderColor ? `border: 1px solid ${options.borderColor};` : ''} ${wrapperStyle}">
      ${innerHtml}
    </div>
  `;
}

export function renderResponsiveMediaBlock(
  block: VideoBlock,
  options: {
    bgColor: string;
    surfaceColor: string;
    textColor: string;
    mutedColor: string;
    borderColor: string;
  }
): string {
  const mediaHtml = renderInlineMedia({
    url: block.videoUrl || '',
    alt: block.headline || block.caption || 'Media',
    mediaType: block.mediaType,
    aspectRatio: block.aspectRatio,
    objectFit: block.objectFit,
    posterImage: block.posterImage,
    autoplay: Boolean(block.autoplay),
    loop: Boolean(block.loop),
    muted: block.muted !== false,
    controls: block.controls !== false,
    rounded: block.rounded !== false,
    surfaceColor: options.surfaceColor,
    borderColor: options.borderColor,
    mutedColor: options.mutedColor,
  });

  return `
    <section class="p-6" style="background-color: ${options.bgColor};">
      ${
        block.headline
          ? `<h2 class="text-xl font-bold font-heading text-center mb-1.5" style="color: ${options.textColor};">${escapeMediaAttr(block.headline)}</h2>`
          : ''
      }
      ${
        block.subheadline
          ? `<p class="text-xs text-center mb-4 leading-relaxed" style="color: ${options.mutedColor};">${escapeMediaAttr(block.subheadline)}</p>`
          : ''
      }
      ${mediaHtml}
      ${
        block.caption
          ? `<p class="text-xs text-center mt-3 leading-relaxed" style="color: ${options.mutedColor};">${escapeMediaAttr(block.caption)}</p>`
          : ''
      }
    </section>
  `;
}
