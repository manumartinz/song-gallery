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
 * columnas mide una fila, `reach`, `coverR`, `cover` si hay portada y
 * `mobile` si es la pantalla de un teléfono).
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
    /* Pocas ondas y anchas (una cada ~40 columnas), con el pico redondeado:
       se ven difuminadas, sin un borde marcado. */
    const amp = 0.1 + f.energy * 0.7;
    const s = 0.5 + 0.5 * Math.sin(d * 0.16 - f.t * 0.7);
    let v = s * s * (3 - 2 * s) * amp * Math.exp(-d / (f.reach * 1.2));
    // Los anillos del beat, anchos y con caída suave (campana, no triángulo).
    for (const ring of f.rings) {
      const off = (d - ring.r) / 5;
      if (off > -3 && off < 3) v += Math.exp(-off * off) * ring.strength * 0.6 * (1 - ring.r / (f.reach * 2.2));
    }
    v += f.pulse * 0.2 * Math.exp(-d / (f.reach * 0.6)); // destello desde el centro
    if (hash(x + y * 131, Math.floor(f.now / 120)) > 0.999 - f.treble * 0.003) v += 0.4;
    const ch = pick(FIELD, v);
    // Lo flojo va en tono tenue: así los bordes de cada onda se esfuman.
    return v < 0.3 && ch !== ' ' ? faint(ch) : ch;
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
    return { key: '', mask: null, letters: 'ASCII', tape: 'ascii   ', scroll: 0, push: 0, beats: 0, sway: 0, cols, rows };
  },
  step(s, f) {
    /* Las cintas casi no se mueven solas: cada beat les da un empujón que se
       frena en ~150 ms, así avanzan a golpes, al ritmo de la música. */
    if (f.kick) {
      s.push += 18 + f.bass * 22;
      s.beats += 1;
    }
    s.push *= Math.exp(-f.dt * 7);
    s.scroll += f.dt * (1.2 + f.energy * 3 + s.push);
    s.sway += f.dt * (0.6 + f.bass * 0.8);
    const title = (f.title || 'ascii').trim();
    s.tape = narrow(`${title.toLowerCase()} ${f.artist ? `- ${f.artist.toLowerCase()} ` : ''}/  `);
    // La portada (si se esquiva) cambia dónde entra el título: también va en la clave.
    const dodge = f.cover && f.mobile;
    const coverKey = dodge ? `${Math.round(f.cx)},${Math.round(f.cy)},${Math.round(f.coverR)}` : '-';
    const key = `${title}:${s.cols}x${s.rows}:${coverKey}`;
    if (key === s.key) return;
    s.key = key;
    s.letters = narrow(title.toUpperCase()).replace(/\s+/g, '') || 'ASCII';

    const words = title.toUpperCase().split(/\s+/);
    // Corta las palabras en dos mitades parejas, por el espacio más central.
    const halves = () => {
      if (words.length < 2) return [words[0], words[0]];
      let best = 1;
      let bestDiff = Infinity;
      for (let i = 1; i < words.length; i += 1) {
        const diff = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
        if (diff < bestDiff) [best, bestDiff] = [i, diff];
      }
      return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
    };

    /* Se dibuja en un lienzo de cols x rows, pero en unidades cuadradas: la
       altura se comprime por `aspect` para que las letras no salgan estiradas.
       Las regiones se dan en columnas y filas. */
    const canvas = document.createElement('canvas');
    canvas.width = s.cols;
    canvas.height = s.rows;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.setTransform(1, 0, 0, 1 / f.aspect, 0, 0);
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#fff';
    // El tamaño más grande con el que `lines` entra en la región (0 si no hay lugar).
    const fit = (lines, w, h) => {
      if (w < 3 || h < 2) return 0;
      context.font = '900 100px system-ui, sans-serif';
      const widest = Math.max(...lines.map((line) => context.measureText(line).width));
      return Math.min((w * 0.92 * 100) / widest, (h * f.aspect * 0.86) / lines.length);
    };
    const paint = (lines, x, y, w, h, size) => {
      context.font = `900 ${size}px system-ui, sans-serif`;
      lines.forEach((line, i) => {
        context.fillText(line, x + w / 2, (y + h / 2) * f.aspect + (i - (lines.length - 1) / 2) * size * 0.95);
      });
    };

    /* En el teléfono, con portada, el título no va detrás de ella: ahí la
       portada ocupa casi todo el ancho y lo tapaba. Se parte en dos y va a los
       lados (una palabra por línea) o arriba y abajo, donde entre más grande
       (en un teléfono vertical suele ser arriba y abajo). En la computadora va
       detrás de la portada, como siempre. */
    let placed = false;
    if (dodge) {
      const [a, b] = halves();
      const halfRows = f.coverR / f.aspect;
      const left = f.cx - f.coverR - 2;
      const right = f.cx + f.coverR + 2;
      // Arriba deja libres también las dos filas del título y el artista.
      const top = f.cy - halfRows - 4;
      const bottom = f.cy + halfRows + 1;
      const sideA = a.split(' ');
      const sideB = b.split(' ');
      const sides = Math.min(fit(sideA, left, s.rows), fit(sideB, s.cols - right, s.rows));
      const bands = Math.min(fit([a], s.cols, top), fit([b], s.cols, s.rows - bottom));
      const size = Math.max(sides, bands);
      // Más chico que unas 4 filas ya no se lee como letra: mejor detrás de la portada.
      if (size >= f.aspect * 4) {
        if (sides >= bands) {
          paint(sideA, 0, 0, left, s.rows, size);
          paint(sideB, right, 0, s.cols - right, s.rows, size);
        } else {
          paint([a], 0, 0, s.cols, top, size);
          paint([b], 0, bottom, s.cols, s.rows - bottom, size);
        }
        placed = true;
      }
    }
    if (!placed) {
      // Sin portada: el título en dos líneas como mucho, a pantalla entera.
      const lines = words.join(' ').length > 12 && words.length > 1 ? halves() : [words.join(' ')];
      paint(lines, 0, 0, s.cols, s.rows, fit(lines, s.cols * 1.02, s.rows));
    }
    const { data } = context.getImageData(0, 0, s.cols, s.rows);
    s.mask = new Float32Array(s.cols * s.rows);
    for (let i = 0; i < s.mask.length; i += 1) s.mask[i] = data[i * 4 + 3] / 255;
  },
  cell(s, x, y, f) {
    if (!s.mask) return ' ';
    /* El título late con el beat: crece apenas y se tuerce de golpe, y vuelve.
       Entre beats solo se mece despacio. */
    const zoom = 1 + f.pulse * 0.06;
    const bend = Math.sin(y * 0.35 + s.sway * 1.5) * (0.3 + f.bass * 1.2 + f.pulse * 3.5);
    const sx = Math.round(s.cols / 2 + (x - s.cols / 2) / zoom + bend);
    const sy = Math.round(s.rows / 2 + (y - s.rows / 2) / zoom);
    const m = sx >= 0 && sx < s.cols && sy >= 0 && sy < s.rows ? s.mask[sy * s.cols + sx] : 0;
    if (m > 0.2) {
      // Las letras de relleno cambian en cada beat, no solas.
      const ch = s.letters[(x + y * 2 + s.beats) % s.letters.length];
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

/* ---------- Lluvia: columnas de caracteres que caen ----------
 * Cada columna tiene una gota con su velocidad y su largo. La cabeza va en
 * tono fuerte, la cola se apaga. En cada beat todas dan un tirón hacia abajo. */
const RAIN = 'abcdefghijklmnopqrstuvwxyz0123456789<>/\\|=+*:;';
const lluvia = {
  id: 'lluvia',
  label: 'lluvia',
  init(cols, rows) {
    const drops = [];
    for (let x = 0; x < cols; x += 1) {
      drops.push({ y: Math.random() * rows * 2 - rows, speed: 4 + Math.random() * 10, len: 4 + Math.random() * 14 });
    }
    return { drops, rows, push: 0 };
  },
  step(s, f) {
    if (f.kick) s.push += 30 + f.bass * 30;
    s.push *= Math.exp(-f.dt * 8);
    for (const d of s.drops) {
      d.y += f.dt * (d.speed * (0.6 + f.energy * 1.4) + s.push * (d.speed / 10));
      if (d.y - d.len > s.rows) {
        d.y = -Math.random() * s.rows * 0.5;
        d.speed = 4 + Math.random() * 10;
        d.len = 4 + Math.random() * 14;
      }
    }
  },
  cell(s, x, y, f) {
    const d = s.drops[x];
    if (!d) return ' ';
    const back = d.y - y; // cuántas filas detrás de la cabeza
    if (back < 0 || back > d.len) return ' ';
    const ch = RAIN[Math.floor(hash(x, y + Math.floor(f.now / 160)) * RAIN.length)];
    if (back < 1) return bright(ch);
    return back > d.len * 0.6 ? faint(ch) : ch;
  },
};

/* ---------- Estrellas: viaje a toda velocidad desde la portada ----------
 * Puntos que nacen cerca del centro y se alejan cada vez más rápido, dejando
 * una estela. El beat mete el acelerador. Se rasterizan en `step` a una
 * grilla y `cell` solo la lee. */
const STAR = ' .:+*#';
const estrellas = {
  id: 'estrellas',
  label: 'estrellas',
  init(cols, rows) {
    const stars = [];
    for (let i = 0; i < Math.round((cols * rows) / 45); i += 1) {
      stars.push({ a: Math.random() * Math.PI * 2, r: Math.random(), z: Math.random() });
    }
    return { stars, buf: new Float32Array(cols * rows), cols, rows, boost: 0 };
  },
  step(s, f) {
    const { buf, cols, rows } = s;
    buf.fill(0);
    // Un viaje tranquilo: el beat empuja apenas y el empujón dura un poco más.
    if (f.kick) s.boost += 0.5 + f.bass * 0.6;
    s.boost *= Math.exp(-f.dt * 3);
    const speed = 0.05 + f.energy * 0.12 + s.boost;
    for (const st of s.stars) {
      const before = st.z;
      // z de 0 (lejos, en el centro) a 1 (pasa al lado): se acelera al acercarse.
      st.z += f.dt * speed * (0.2 + st.z * 1.6);
      if (st.z > 1.15) {
        st.a = Math.random() * Math.PI * 2;
        st.z = Math.random() * 0.15;
        continue;
      }
      const far = f.reach * 1.6;
      const at = (z) => (f.coverR * 0.6 + z * z * far) * (0.6 + st.r * 0.4);
      const r1 = at(before);
      const r2 = at(st.z);
      const dx = Math.cos(st.a);
      const dy = Math.sin(st.a) / f.aspect;
      // La estela: de donde estaba a donde está.
      const steps = Math.max(1, Math.ceil(r2 - r1));
      for (let k = 0; k <= steps; k += 1) {
        const r = r1 + ((r2 - r1) * k) / steps;
        const x = Math.round(f.cx + dx * r);
        const y = Math.round(f.cy + dy * r);
        if (x < 0 || x >= cols || y < 0 || y >= rows) continue;
        const v = (0.25 + st.z * 0.8) * (0.4 + (0.6 * k) / steps);
        buf[y * cols + x] = Math.max(buf[y * cols + x], v);
      }
    }
  },
  cell(s, x, y) {
    const v = s.buf[y * s.cols + x];
    if (!v) return ' ';
    const ch = pick(STAR, v);
    return v > 0.9 ? bright(ch) : v < 0.35 ? faint(ch) : ch;
  },
};

/* ---------- Espiral: brazos que giran alrededor de la portada ----------
 * Una espiral logarítmica de varios brazos, tranquila aunque suene algo
 * fuerte: gira despacio, la música apenas la acelera y la aviva, y el beat
 * le da un empujoncito suave en vez de un giro brusco. */
const espiral = {
  id: 'espiral',
  label: 'espiral',
  init: () => ({ spin: 0, push: 0, glow: 0 }),
  step(s, f) {
    if (f.kick) s.push += 0.6 + f.bass * 0.6;
    s.push *= Math.exp(-f.dt * 3);
    s.spin += f.dt * (0.2 + f.energy * 0.15 + s.push);
    // El brillo sigue a la música muy de a poco: nada de destellos.
    s.glow += (f.energy - s.glow) * Math.min(1, f.dt * 1.5);
  },
  cell(s, x, y, f) {
    const { dx, dy, d } = polar(x, y, f);
    const a = Math.atan2(dy, dx);
    const arms = 4;
    const w = Math.sin(a * arms + Math.log(Math.max(1, d)) * 3.2 - s.spin * 2);
    const fade = Math.exp(-d / (f.reach * 1.3));
    const v = ((w + 1) / 2) ** 2 * (0.42 + s.glow * 0.2) * (0.5 + fade);
    const ch = pick(DENSE, v);
    return v > 0.85 ? bright(ch) : v < 0.25 ? faint(ch) : ch;
  },
};

export const BACKGROUNDS = [ondas, plasma, fuego, terreno, letra, lluvia, estrellas, espiral];
