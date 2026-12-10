/**
 * La firma en ASCII para la tarjeta de compartir: «MANU A. / MARTÍNEZ» en
 * letras gigantes hechas de caracteres, sobre un muro tenue de cintas con el
 * nombre, como el fondo «letra» de /ascii.
 *
 * El servidor no tiene un lienzo donde escribir con una fuente y leer los
 * píxeles, como hace /ascii en el navegador; por eso las letras salen de una
 * tipografía de píxeles propia, de 9 filas (las dos de arriba para la tilde).
 * Devuelve filas de texto; og.js las pinta y les pone el arcoíris.
 */
const GLYPHS = {
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  I: ['111', '010', '010', '010', '010', '010', '111'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '.': ['00', '00', '00', '00', '00', '11', '11'],
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
};
const ACCENT = { I: ['001', '010'] }; // la Í
const GLYPH_ROWS = 9;

/** Una línea de texto como matriz de 0/1, con una columna entre letras. */
function rasterize(line) {
  const rows = Array.from({ length: GLYPH_ROWS }, () => '');
  [...line].forEach((raw, i) => {
    const ch = raw === 'Í' ? 'I' : raw;
    const glyph = GLYPHS[ch];
    const width = glyph[0].length;
    const accent = raw === 'Í' ? ACCENT.I : ['0'.repeat(width), '0'.repeat(width)];
    const tall = [...accent, ...glyph];
    for (let r = 0; r < GLYPH_ROWS; r += 1) rows[r] += (i ? '0' : '') + tall[r];
  });
  return rows;
}

const LINES = ['MANU A.', 'MARTÍNEZ'];
const LETTERS = 'MANUA.MARTÍNEZ';
const TAPE = 'manu a. martínez /  ';

/**
 * @param {number} cols columnas de la grilla
 * @param {number} rows filas de la grilla
 * @param {number} aspect alto de una fila / ancho de una columna
 * @returns {{ letters: string[], wall: string[] }} filas de igual largo; en
 *   `letters` lo que no es letra va en blanco, y en `wall` lo que sí.
 */
export function asciiSignature(cols, rows, aspect) {
  const lines = LINES.map(rasterize);
  const gap = 1;
  const maskW = Math.max(...lines.map((l) => l[0].length));
  const maskH = lines.length * GLYPH_ROWS + (lines.length - 1) * gap;
  const mask = [];
  lines.forEach((l, i) => {
    if (i) for (let g = 0; g < gap; g += 1) mask.push('0'.repeat(maskW));
    // Cada línea centrada sobre la más ancha.
    const pad = Math.floor((maskW - l[0].length) / 2);
    l.forEach((row) => mask.push('0'.repeat(pad) + row + '0'.repeat(maskW - pad - row.length)));
  });

  /* Columnas y filas por píxel: lo más grande que entre, con píxeles
     cuadrados (una fila mide `aspect` columnas). */
  const kx = Math.min((cols * 0.9) / maskW, ((rows * 0.82) / maskH) * aspect);
  const ky = kx / aspect;
  const x0 = (cols - maskW * kx) / 2;
  const y0 = (rows - maskH * ky) / 2;

  const letters = [];
  const wall = [];
  for (let y = 0; y < rows; y += 1) {
    let a = '';
    let b = '';
    const dir = y % 2 === 0 ? 1 : -1;
    const shift = Math.floor(y * 7 + dir * (y % 5) * 3);
    for (let x = 0; x < cols; x += 1) {
      const px = Math.floor((x - x0) / kx);
      const py = Math.floor((y - y0) / ky);
      const on = py >= 0 && py < maskH && px >= 0 && px < maskW && mask[py][px] === '1';
      if (on) {
        a += LETTERS[(x + y * 2) % LETTERS.length];
        b += ' ';
      } else {
        a += ' ';
        b += TAPE[(((x + shift) % TAPE.length) + TAPE.length) % TAPE.length];
      }
    }
    letters.push(a);
    wall.push(b);
  }
  return { letters, wall };
}
