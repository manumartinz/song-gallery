/**
 * Los fondos de /ascii. Cada canción nueva pasa al siguiente; `b` también.
 *
 * Un fondo es { id, label, init, step, cell }:
 *  - init(cols, rows)  -> su estado, que se rehace al cambiar el tamaño.
 *  - step(state, f)    -> avanza un cuadro (lo que se mueve solo: el
 *                         fuego, las colinas).
 *  - cell(state, x, y, f) -> el carácter de esa celda. Envuelto con `bright`
 *                         se pinta más fuerte (la cresta de una colina, por ejemplo).
 *
 * `f` es lo que comparten todos en cada cuadro: el audio (bass, mid, treble,
 * energy entre 0 y 1; `kick` en el cuadro de un beat y `pulse`, que vale 1
 * en el beat y cae a 0 en unos 200 ms: es lo que hace que se sienta), el tiempo
 * (now en ms, dt en segundos, t la fase que acelera con los graves), y la
 * geometría (cols, rows, el centro de la portada cx/cy, `aspect` = cuántas
 * columnas mide una fila, `reach` y `coverR`).
 *
 * Solo ASCII y sin anchos raros: la escena pinta fila por fila y depende de
 * que cada carácter ocupe exactamente una columna.
 */

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/* Fuera lo que no ocupa justo una columna (emojis, letras asiáticas, rayas
   largas): la escena pinta filas enteras y un carácter ancho las corre. */
const narrow = (text) => text.replace(/[\u2010-\u2015]/g, '-').replace(/[^\u0020-\u024F]/g, '');
const pick = (ramp, v) => ramp[Math.floor(clamp(v) * (ramp.length - 1))];

/* Tres tonos: tenue (`faint`), normal (el carácter solo) y fuerte
   (`bright`). La marca va delante y no ocupa columna: la escena la quita. */
const MARK = '\u0001';
const FAINT = '\u0002';
/** Un carácter que se pinta con más fuerza que el resto del fondo. */
export const bright = (ch) => MARK + ch;
export const isBright = (cell) => cell.length === 2 && cell[0] === MARK;
/** Un carácter que se pinta más apagado: textura que no compite. */
export const faint = (ch) => FAINT + ch;
export const isFaint = (cell) => cell.length === 2 && cell[0] === FAINT;

const FIELD = ' ..::-=+*';
const DENSE = ' .:-=+*#%@';

/** Distancia al centro de la portada, en columnas (las filas se estiran). */
function polar(x, y, f) {
  const dx = x - f.cx;
  const dy = (y - f.cy) * f.aspect;
  return { dx, dy, d: Math.sqrt(dx * dx + dy * dy) };
}

/* ---------- Ondas: las de siempre, con anillos en cada golpe ---------- */
const ondas = {
  id: 'ondas',
  label: 'ondas',
  init: () => ({}),
  step() {},
  cell(_, x, y, f) {
    const { d } = polar(x, y, f);
    const amp = 0.1 + f.energy * 0.95;
    let v = (0.5 + 0.5 * Math.sin(d * 0.32 - f.t)) * amp * Math.exp(-d / f.reach);
    for (const ring of f.rings) {
      const off = Math.abs(d - ring.r);
      if (off < 2.2) v += (1 - off / 2.2) * ring.strength * (1 - ring.r / (f.reach * 2.2));
    }
    v += f.pulse * 0.3 * Math.exp(-d / (f.reach * 0.6)); // destello desde el centro
    if (hash(x + y * 131, Math.floor(f.now / 120)) > 0.996 - f.treble * 0.01) v += 0.5;
    return pick(FIELD, v);
  },
};

/* ---------- Plasma: ondas cruzadas que se mezclan ---------- */
const plasma = {
  id: 'plasma',
  label: 'plasma',
  init: () => ({}),
  step() {},
  cell(_, x, y, f) {
    const { d } = polar(x, y, f);
    const t = f.t * 0.6;
    const yy = y * f.aspect;
    const v =
      Math.sin(x * 0.11 + t) +
      Math.sin(yy * 0.09 - t * 1.2) +
      Math.sin((x + yy) * 0.06 + t * 0.6) +
      Math.sin(d * 0.12 - t * 1.5);
    const n = (v + 4) / 8;
    return pick(DENSE, n * n * (0.35 + f.energy * 0.95 + f.pulse * 0.7));
  },
};

/* ---------- Fuego: llamas que suben desde abajo ---------- */
const FIRE = ' .:-=+*#%@';
const fuego = {
  id: 'fuego',
  label: 'fuego',
  init(cols, rows) {
    return { heat: new Float32Array(cols * rows), cols, rows };
  },
  step(s, f) {
    const { heat, cols, rows } = s;
    const base = 0.45 + f.bass * 0.6 + f.pulse * 0.5;
    for (let x = 0; x < cols; x += 1) {
      heat[(rows - 1) * cols + x] = Math.random() < 0.65 ? base : base * 0.35;
    }
    // Cuánto se enfría por fila: con más música, llamas más altas.
    const decay = 2 / (rows * (0.25 + f.energy * 0.6 + f.pulse * 0.5));
    for (let y = 0; y < rows - 1; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const r = Math.random();
        const to = Math.max(0, Math.min(cols - 1, x - (r < 0.35 ? 1 : 0)));
        heat[y * cols + to] = Math.max(0, heat[(y + 1) * cols + x] - r * decay);
      }
    }
  },
  cell(s, x, y) {
    const v = s.heat[y * s.cols + x];
    const ch = pick(FIRE, v);
    return v > 0.85 ? bright(ch) : ch;
  },
};

/* ---------- Terreno: colinas que pasan de lado ---------- */
const ridge = (x, seed) =>
  0.5 + 0.25 * Math.sin(x * 0.045 + seed * 2) + 0.15 * Math.sin(x * 0.11 + seed) + 0.1 * Math.sin(x * 0.27 + seed * 3);

const terreno = {
  id: 'terreno',
  label: 'terreno',
  init: () => ({ scroll: 0 }),
  step(s, f) {
    s.scroll += f.dt * (4 + f.energy * 16 + f.pulse * 40);
  },
  cell(s, x, y, f) {
    const near = (xx) => f.rows - 1 - ridge(xx + s.scroll, 0) * f.rows * (0.22 + f.bass * 0.4 + f.pulse * 0.18);
    const far = (xx) => f.rows * 0.62 - ridge(xx + s.scroll * 0.4, 5) * f.rows * 0.3;
    const yn = near(x);
    if (y >= yn) {
      if (y - yn < 1) {
        const slope = near(x + 1) - near(x - 1);
        return bright(slope > 0.7 ? '\\' : slope < -0.7 ? '/' : '_');
      }
      return (x + Math.floor(s.scroll)) % 4 === 0 && y % 2 === 0 ? '.' : ' ';
    }
    const yf = far(x);
    if (y >= yf) {
      if (y - yf < 1) return '-';
      return (x + Math.floor(s.scroll * 0.4)) % 7 === 0 && y % 3 === 0 ? '.' : ' ';
    }
    // Cielo: alguna estrella suelta que titila con los agudos.
    return hash(x, y) > 0.985 && hash(x + y, Math.floor(f.now / 300)) > 0.4 - f.treble ? '.' : ' ';
  },
};

/* ---------- Letra: el título enorme sobre un muro de texto ----------
 *
 * Afuera de las letras, cada fila es una cinta con «título — artista» que
 * corre de lado, una fila para cada lado y a velocidades distintas, en tono
 * tenue. Adentro, el título gigante en tono fuerte, recortado sobre ese muro
 * como un afiche. El borde de las letras va en tono normal para que la forma
 * no quede cortada en seco. */
const letra = {
  id: 'letra',
  label: 'letra',
  init(cols, rows) {
    return { key: '', mask: null, letters: 'ASCII', tape: 'ascii   ', scroll: 0, cols, rows };
  },
  step(s, f) {
    // Las cintas corren con la música y dan un salto en cada beat.
    s.scroll += f.dt * (3 + f.energy * 14) + (f.pulse > 0.99 ? 4 : 0);
    const title = (f.title || 'ascii').trim();
    s.tape = narrow(`${title.toLowerCase()} ${f.artist ? `- ${f.artist.toLowerCase()} ` : ''}/  `);
    const key = `${title}:${s.cols}x${s.rows}`;
    if (key === s.key) return;
    s.key = key;
    s.letters = narrow(title.toUpperCase()).replace(/\s+/g, '') || 'ASCII';

    // El título en dos líneas como mucho, cortado por el espacio más central.
    const words = title.toUpperCase().split(/\s+/);
    let lines = [words.join(' ')];
    if (words.length > 1 && lines[0].length > 12) {
      let best = 1;
      let bestDiff = Infinity;
      for (let i = 1; i < words.length; i += 1) {
        const diff = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
        if (diff < bestDiff) [best, bestDiff] = [i, diff];
      }
      lines = [words.slice(0, best).join(' '), words.slice(best).join(' ')];
    }

    /* Se dibuja en un lienzo de cols x rows, pero en unidades cuadradas: la
       altura se comprime por `aspect` para que las letras no salgan estiradas. */
    const canvas = document.createElement('canvas');
    canvas.width = s.cols;
    canvas.height = s.rows;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const tall = s.rows * f.aspect;
    context.setTransform(1, 0, 0, 1 / f.aspect, 0, 0);
    context.font = '900 100px system-ui, sans-serif';
    const widest = Math.max(...lines.map((line) => context.measureText(line).width));
    const size = Math.min((s.cols * 0.94 * 100) / widest, (tall * 0.86) / lines.length);
    context.font = `900 ${size}px system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#fff';
    lines.forEach((line, i) => {
      context.fillText(line, s.cols / 2, tall / 2 + (i - (lines.length - 1) / 2) * size * 0.95);
    });
    const { data } = context.getImageData(0, 0, s.cols, s.rows);
    s.mask = new Float32Array(s.cols * s.rows);
    for (let i = 0; i < s.mask.length; i += 1) s.mask[i] = data[i * 4 + 3] / 255;
  },
  cell(s, x, y, f) {
    if (!s.mask) return ' ';
    // Las ondas del bajo tuercen las letras de lado, fila por fila.
    const sx = Math.round(x + Math.sin(y * 0.35 + f.t * 1.5) * (0.5 + f.bass * 3 + f.pulse * 4));
    const m = sx >= 0 && sx < s.cols ? s.mask[y * s.cols + sx] : 0;
    if (m > 0.2) {
      const ch = s.letters[(x + y * 2 + Math.floor(f.now / 200)) % s.letters.length];
      return m > 0.5 ? bright(ch) : ch;
    }
    // El muro: cada fila una cinta, alternando sentido y con su velocidad.
    const tape = s.tape;
    const dir = y % 2 === 0 ? 1 : -1;
    const speed = 0.7 + (y % 5) * 0.18;
    const at = x + dir * Math.floor(s.scroll * speed) + y * 7;
    const ch = tape[((at % tape.length) + tape.length) % tape.length];
    return ch === ' ' ? ' ' : faint(ch);
  },
};

export const BACKGROUNDS = [ondas, plasma, fuego, terreno, letra];
