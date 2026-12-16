export interface OptimizedImageResult {
  file: File;
  dimensions?: string;
  originalDimensions?: string;
  originalSize: number;
  optimizedSize: number;
  wasOptimized: boolean;
}

export function formatMediaBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'Cloud Asset';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function loadImageDimensions(file: File): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, revoke: () => URL.revokeObjectURL(objectUrl) });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Image decode unavailable'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Resizes and compresses large images to Full HD (max 1920px longest side) so Android TVs
 * download and decode playlist slides without showing a loading spinner.
 */
export async function optimizeImageForTv(
  file: File,
  options: { maxDimension?: number; targetMaxBytes?: number; autoOptimize?: boolean } = {}
): Promise<OptimizedImageResult> {
  const maxDimension = options.maxDimension ?? 1920;
  const targetMaxBytes = options.targetMaxBytes ?? 750 * 1024;
  const autoOptimize = options.autoOptimize !== false;

  if (!file.type.startsWith('image/') || typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return {
      file,
      originalSize: file.size,
      optimizedSize: file.size,
      wasOptimized: false,
    };
  }

  let loaded: { img: HTMLImageElement; revoke: () => void } | null = null;
  try {
    loaded = await loadImageDimensions(file);
    const { img } = loaded;
    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;
    if (!origW || !origH) {
      return {
        file,
        originalSize: file.size,
        optimizedSize: file.size,
        wasOptimized: false,
      };
    }

    const originalDimensions = `${origW}x${origH}`;
    const scale = Math.min(1, maxDimension / origW, maxDimension / origH);
    const needsResize = scale < 1;
    const needsCompress = file.size > 500 * 1024;

    if (!autoOptimize || (!needsResize && !needsCompress)) {
      return {
        file,
        dimensions: originalDimensions,
        originalDimensions,
        originalSize: file.size,
        optimizedSize: file.size,
        wasOptimized: false,
      };
    }

    const outW = Math.max(1, Math.round(origW * scale));
    const outH = Math.max(1, Math.round(origH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        file,
        dimensions: originalDimensions,
        originalDimensions,
        originalSize: file.size,
        optimizedSize: file.size,
        wasOptimized: false,
      };
    }

    // Preserve clean black backdrop if converting opaque/semi-transparent artwork for TV
    if (file.type !== 'image/png' && file.type !== 'image/webp') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
    }
    ctx.drawImage(img, 0, 0, outW, outH);

    // Prefer WebP for PNG/WebP (keeps alpha & small size) and JPEG for JPEG/other photos
    const preferredMime =
      file.type === 'image/png' || file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

    let bestBlob: Blob | null = null;
    for (const q of [0.86, 0.78, 0.7]) {
      const candidate = await canvasToBlob(canvas, preferredMime, q);
      if (candidate && candidate.size > 0) {
        bestBlob = candidate;
        if (candidate.size <= targetMaxBytes) break;
      }
    }
    if (!bestBlob && preferredMime !== 'image/jpeg') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, 0, 0, outW, outH);
      bestBlob = await canvasToBlob(canvas, 'image/jpeg', 0.84);
    }

    if (!bestBlob || bestBlob.size === 0 || (!needsResize && bestBlob.size >= file.size)) {
      return {
        file,
        dimensions: originalDimensions,
        originalDimensions,
        originalSize: file.size,
        optimizedSize: file.size,
        wasOptimized: false,
      };
    }

    const ext = bestBlob.type === 'image/webp' ? '.webp' : '.jpg';
    const baseName = file.name.replace(/\.[^/.]+$/, '');
    const optimizedFile = new File([bestBlob], `${baseName}${ext}`, {
      type: bestBlob.type,
      lastModified: Date.now(),
    });

    return {
      file: optimizedFile,
      dimensions: `${outW}x${outH}`,
      originalDimensions,
      originalSize: file.size,
      optimizedSize: optimizedFile.size,
      wasOptimized: true,
    };
  } catch {
    return {
      file,
      originalSize: file.size,
      optimizedSize: file.size,
      wasOptimized: false,
    };
  } finally {
    loaded?.revoke();
  }
}
