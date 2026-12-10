/**
 * Extrae el color dominante de una portada para teñir los acentos.
 *
 * Dibuja la miniatura en un canvas diminuto y promedia los pixeles. Requiere
 * que la imagen llegue con CORS (i.scdn.co lo permite); si no, se cae con
 * gracia al acento neutro en vez de romper nada.
 */

const cache = new Map();
const FALLBACK = '#f4f1ea';
const SAMPLE = 12; // 12x12 px es suficiente para un promedio estable

/** Sube la luminosidad hasta que el color sirva de acento sobre fondo oscuro. */
function ensureReadable(r, g, b) {
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  // Siempre enteros: con decimales, rgbToHex armaba un hex invalido y la
  // historia para Instagram perdia el color de la portada.
  if (luminance >= 0.55) return [r, g, b].map(Math.round);
  const boost = Math.min(2.6, 0.62 / Math.max(luminance, 0.06));
  return [r, g, b].map((channel) => Math.min(255, Math.round(channel * boost)));
}

export function dominantColor(src) {
  if (!src) return Promise.resolve(FALLBACK);
  if (cache.has(src)) return Promise.resolve(cache.get(src));

  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';

    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE;
        canvas.height = SAMPLE;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0, SAMPLE, SAMPLE);
        const { data } = context.getImageData(0, 0, SAMPLE, SAMPLE);

        let r = 0;
        let g = 0;
        let b = 0;
        let counted = 0;

        for (let i = 0; i < data.length; i += 4) {
          const [pr, pg, pb] = [data[i], data[i + 1], data[i + 2]];
          const max = Math.max(pr, pg, pb);
          const min = Math.min(pr, pg, pb);
          // Ignora pixeles casi grises: no aportan identidad cromatica.
          if (max - min < 18) continue;
          r += pr;
          g += pg;
          b += pb;
          counted += 1;
        }

        if (!counted) {
          cache.set(src, FALLBACK);
          resolve(FALLBACK);
          return;
        }

        const [nr, ng, nb] = ensureReadable(r / counted, g / counted, b / counted);
        const color = `rgb(${nr}, ${ng}, ${nb})`;
        cache.set(src, color);
        resolve(color);
      } catch {
        // Canvas contaminado por falta de CORS: acento neutro.
        cache.set(src, FALLBACK);
        resolve(FALLBACK);
      }
    };

    image.onerror = () => {
      cache.set(src, FALLBACK);
      resolve(FALLBACK);
    };

    image.src = src;
  });
}

/**
 * El color con más presencia de una portada, vivo: para /ascii.
 *
 * `dominantColor` promedia todos los píxeles con color y después aclara
 * multiplicando los canales. Para el acento de la página sirve, pero en una
 * portada con dos colores fuertes el promedio da un gris tibio, y el aclarado
 * lo empuja al blanco: el fondo de /ascii quedaba pálido. Aquí, en cambio, se
 * cuenta cuánto pesa cada tono (más si el píxel es saturado y luminoso), se
 * elige el que más pesa y se devuelve con saturación y luz fijas para leerse
 * sobre negro.
 *
 * Recibe una imagen ya cargada con CORS. Devuelve null si la portada es casi
 * gris (blanco y negro): ahí no hay color que rescatar.
 */
export function vividColor(image) {
  try {
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);

    const BUCKETS = 24;
    const weight = new Float32Array(BUCKETS);
    const sumX = new Float32Array(BUCKETS); // el tono se promedia en círculo
    const sumY = new Float32Array(BUCKETS);
    const sumS = new Float32Array(BUCKETS);
    let total = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const chroma = max - min;
      const s = max ? chroma / max : 0;
      if (s < 0.12 || max < 0.18) continue; // grises y sombras no cuentan
      let h;
      if (max === r) h = ((g - b) / chroma + 6) % 6;
      else if (max === g) h = (b - r) / chroma + 2;
      else h = (r - g) / chroma + 4;
      h /= 6;
      const w = s * s * max;
      const bucket = Math.floor(h * BUCKETS) % BUCKETS;
      weight[bucket] += w;
      sumX[bucket] += Math.cos(h * Math.PI * 2) * w;
      sumY[bucket] += Math.sin(h * Math.PI * 2) * w;
      sumS[bucket] += s * w;
      total += w;
    }
    // Casi sin color en toda la portada: que mande el tono neutro.
    if (total < size * size * 0.02) return null;

    // El tono que más pesa, junto con sus dos vecinos para no partirlo en dos.
    let best = 0;
    for (let i = 1; i < BUCKETS; i += 1) if (weight[i] > weight[best]) best = i;
    let x = 0;
    let y = 0;
    let sat = 0;
    let w = 0;
    for (const i of [best - 1, best, best + 1]) {
      const k = (i + BUCKETS) % BUCKETS;
      x += sumX[k];
      y += sumY[k];
      sat += sumS[k];
      w += weight[k];
    }
    const hue = ((Math.atan2(y, x) / (Math.PI * 2) + 1) % 1) * 360;
    const saturation = Math.round(Math.min(92, Math.max(68, (sat / w) * 100)));
    return `hsl(${Math.round(hue)}, ${saturation}%, 62%)`;
  } catch {
    return null; // portada sin CORS
  }
}

/**
 * La portada en 32x32, con cada píxel avivado para leerse sobre negro: más
 * saturado y con la luz entre media y alta. Los grises siguen grises. Es la
 * paleta con la que /ascii tiñe el fondo por zonas y las partículas que se
 * desprenden de la portada. Devuelve null si la portada no deja leerse (CORS).
 */
export const PALETTE_SIZE = 32;

export function coverPalette(image) {
  try {
    const size = PALETTE_SIZE;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      let l = (max + min) / 2;
      const chroma = max - min;
      let s = chroma ? chroma / (1 - Math.abs(2 * l - 1)) : 0;
      let h = 0;
      if (chroma) {
        if (max === r) h = ((g - b) / chroma + 6) % 6;
        else if (max === g) h = (b - r) / chroma + 2;
        else h = (r - g) / chroma + 4;
      }
      // Avivar: lo que tiene algo de color, saturado; todo, con luz legible.
      if (s > 0.1) s = Math.min(0.95, Math.max(0.6, s * 1.25));
      l = Math.min(0.72, Math.max(0.5, l));
      const c = (1 - Math.abs(2 * l - 1)) * s;
      const x = c * (1 - Math.abs((h % 2) - 1));
      const m = l - c / 2;
      const [rr, gg, bb] =
        h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
      data[i] = Math.round((rr + m) * 255);
      data[i + 1] = Math.round((gg + m) * 255);
      data[i + 2] = Math.round((bb + m) * 255);
      data[i + 3] = 255;
    }
    return data;
  } catch {
    return null;
  }
}
