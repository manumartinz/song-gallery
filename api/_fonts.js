/**
 * Inter para las imágenes que dibuja @vercel/og, la misma letra de la web.
 *
 * Satori no lee WOFF2, así que van los WOFF de @fontsource desde jsDelivr. Se
 * piden una vez por instancia y quedan en memoria; si fallan, la imagen sale
 * con la letra por defecto de @vercel/og en vez de no salir.
 */
const BASE = 'https://cdn.jsdelivr.net/npm/@fontsource/inter@5/files/inter-latin';

let pending = null;
let pendingMono = null;

/** JetBrains Mono, para la firma en ASCII: los caracteres tienen que encolumnar. */
export function loadMono() {
  if (!pendingMono) {
    pendingMono = fetch('https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono@5/files/jetbrains-mono-latin-700-normal.woff')
      .then(async (response) => {
        if (!response.ok) throw new Error(`JetBrains Mono: ${response.status}`);
        return { name: 'Mono', data: await response.arrayBuffer(), weight: 700, style: 'normal' };
      })
      .catch(() => {
        pendingMono = null;
        return undefined;
      });
  }
  return pendingMono;
}

export function loadInter() {
  if (!pending) {
    pending = Promise.all(
      [400, 600, 700].map(async (weight) => {
        const response = await fetch(`${BASE}-${weight}-normal.woff`);
        if (!response.ok) throw new Error(`Inter ${weight}: ${response.status}`);
        return { name: 'Inter', data: await response.arrayBuffer(), weight, style: 'normal' };
      }),
    ).catch(() => {
      pending = null; // que la siguiente lo vuelva a intentar
      return undefined;
    });
  }
  return pending;
}
