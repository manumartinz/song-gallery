import { useEffect, useRef } from 'react';
import { readBeatEnergy, readSpectrum } from '../lib/analyser.js';
import { BACKGROUNDS, isBright, isFaint } from '../lib/asciiBackgrounds.js';
import { vividColor } from '../lib/color.js';
import { formatSeconds } from '../lib/format.js';

/**
 * /ascii: la canción que suena, dibujada con caracteres y movida por el audio.
 *
 *  - En el centro, la portada en ASCII, quieta: cada celda elige su carácter
 *    por la luz de ese trozo de la portada, y el color sale de la propia
 *    portada. Lo que se mueve con la música es solo el fondo.
 *  - Alrededor, uno de los fondos de lib/asciiBackgrounds.js (ondas, plasma,
 *    fuego, terreno, letra). Cada canción nueva trae el siguiente, y `b` también.
 *  - Abajo, solo el progreso y el volumen. El espectro se analiza (es lo que
 *    mueve todo lo demás) pero no se dibuja en barras.
 *
 * Todo se pinta por filas: una llamada a fillText por fila en vez de una por
 * carácter. Con una fuente monoespaciada las columnas cuadran solas, y son
 * unas 70 llamadas por cuadro en lugar de diez mil. El color de la portada se
 * pone de un golpe: se escriben sus caracteres en blanco en una capa aparte y
 * se pinta la portada encima con `source-in`, que solo deja color donde hay
 * letra.
 *
 * Sin datos del analizador (Safari de iOS, fuente sin CORS) se mueve con un
 * pulso calculado, como el visualizador de «Ahora suena».
 */

const FONT = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace';
// De menos a más tinta, para la portada.
const RAMP = " .'`^\",:;Il!i~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
const FPS = 30;
const BG = '#07070a';
const INK = '#f4f1ea';

const VOL_BAR = 10; // celdas de la barra de volumen

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

/** Luz (0..1) de cada celda de la portada, muestreada a la rejilla. */
function sampleLuma(image, cols, rows) {
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, cols, rows);
  try {
    const { data } = context.getImageData(0, 0, cols, rows);
    const luma = new Float32Array(cols * rows);
    for (let i = 0; i < luma.length; i += 1) {
      const o = i * 4;
      luma[i] = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
    }
    return luma;
  } catch {
    return null; // portada sin CORS: se dibuja sin ella
  }
}

/** Centra `text` en una fila de `cols` caracteres, recortando si no cabe. */
function center(text, cols) {
  const clipped = text.length > cols ? `${text.slice(0, Math.max(0, cols - 1))}…` : text;
  const pad = Math.max(0, Math.floor((cols - clipped.length) / 2));
  return ' '.repeat(pad) + clipped;
}

export default function AsciiScene({
  track,
  sourceName,
  isPlaying,
  duration,
  subscribePosition,
  reducedMotion,
  volume,
  muted,
  onVolume,
  onToggleMute,
  onToggle,
  onClose,
}) {
  const canvasRef = useRef(null);
  const closeRef = useRef(null);
  // El volumen se pinta en el lienzo; encima van un botón y un range de verdad,
  // invisibles, colocados sobre esas celdas en cada cambio de tamaño.
  const muteRef = useRef(null);
  const rangeRef = useRef(null);
  // El bucle vive una sola vez; lo que cambia lo lee de aquí.
  const live = useRef({});
  live.current = { track, sourceName, isPlaying, duration, reducedMotion, volume, muted };
  const position = useRef(0);
  /* El puntero, en píxeles CSS del lienzo. `at` es cuándo se movió por
     última vez: quieto un rato, la deformación se apaga sola. */
  const pointer = useRef({ x: 0, y: 0, at: -Infinity, inside: false, speed: 0 });
  const onPointerMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const p = pointer.current;
    const now = performance.now();
    const dt = Math.max(1, now - p.at);
    const moved = p.inside ? Math.hypot(x - p.x, y - p.y) : 0;
    // Velocidad en px/s, suavizada: de ella sale el remolino.
    p.speed += ((moved / dt) * 1000 - p.speed) * 0.3;
    Object.assign(p, { x, y, at: now, inside: true });
  };
  const onPointerLeave = () => {
    pointer.current.inside = false;
  };
  const cover = useRef({ url: null, image: null });
  // El fondo: cuál toca y cuándo cambió, para el fundido de entrada.
  const background = useRef({ index: Math.floor(Math.random() * BACKGROUNDS.length), at: -Infinity });
  const nextBackground = () => {
    const current = background.current;
    background.current = { index: (current.index + 1) % BACKGROUNDS.length, at: performance.now() };
  };
  const lastTrackId = useRef(track?.id || null);
  useEffect(() => {
    const id = track?.id || null;
    if (id && lastTrackId.current && id !== lastTrackId.current) nextBackground();
    if (id) lastTrackId.current = id;
  }, [track?.id]);

  useEffect(() => subscribePosition((seconds) => (position.current = seconds)), [subscribePosition]);

  // La portada, con CORS para poder leer sus píxeles. i.scdn.co lo permite.
  const artUrl = track?.art?.md || track?.art?.lg || null;
  useEffect(() => {
    cover.current = { url: artUrl, image: null };
    if (!artUrl) return undefined;
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      // Su color vivo, una vez por portada: es el que tiñe el fondo.
      if (!cancelled) cover.current = { url: artUrl, image, vivid: vividColor(image) };
    };
    image.src = artUrl;
    return () => {
      cancelled = true;
    };
  }, [artUrl]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      } else if (event.key === 'b' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        nextBackground();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.body.classList.add('is-now', 'is-ascii');
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.body.classList.remove('is-now', 'is-ascii');
    };
  }, [onClose]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    const layer = document.createElement('canvas'); // la portada, antes de teñirla
    const layerContext = layer.getContext('2d');

    let grid = null; // medidas de la rejilla; se rehacen al cambiar el tamaño
    let lumaKey = '';
    let luma = null;
    let raf = 0;
    let last = 0;
    let phase = 0;
    let accent = INK;
    let accentAt = -Infinity;
    let bassAvg = 0;
    let kickAt = -Infinity;
    /* Detector de beat, sobre la energía de lo que suena por debajo de 150 Hz
       (readBeatEnergy). Hay beat cuando esa energía salta bastante por encima
       de su media del último segundo y venía subiendo: así marca igual en un
       tema suave que en uno cargado, y un bajo sostenido no cuenta. Corre en
       cada cuadro del navegador, no solo en los que se dibujan, para no
       perderse un golpe corto. */
    const history = [];
    let energyBefore = 0;
    let beatAt = -Infinity;
    let beatPending = false; // lo recoge el próximo cuadro dibujado
    let hasBeatData = false;

    const listen = (now, props) => {
      const e = props.track && props.isPlaying && !props.reducedMotion ? readBeatEnergy() : null;
      hasBeatData = e !== null;
      if (e === null) {
        history.length = 0;
        energyBefore = 0;
        return;
      }
      history.push(e);
      if (history.length > 70) history.shift(); // ~1 s a 60 fps
      const mean = history.reduce((a, b) => a + b, 0) / history.length;
      const spread = Math.sqrt(history.reduce((a, b) => a + (b - mean) ** 2, 0) / history.length);
      if (
        history.length > 20 &&
        e > mean + Math.max(spread * 1.3, mean * 0.22) &&
        e > energyBefore &&
        e > 0.004 &&
        now - beatAt > 250
      ) {
        beatAt = now;
        beatPending = true;
      }
      energyBefore = e;
    };
    const rings = [];
    let smooth = [];
    let bgState = null;
    let warp = 0; // cuánto deforma el puntero ahora mismo, de 0 a 1
    let bgKey = '';

    const measure = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.round(canvas.clientWidth * ratio);
      const height = Math.round(canvas.clientHeight * ratio);
      canvas.width = width;
      canvas.height = height;

      // Unas 150 columnas en escritorio; en el teléfono manda el mínimo legible.
      const font = clamp(Math.round(canvas.clientWidth / 90), 8, 15) * ratio;
      context.font = `${font}px ${FONT}`;
      const charW = context.measureText('M').width;
      const lineH = Math.round(font * 1.18);
      const cols = Math.floor(width / charW);
      const rows = Math.floor(height / lineH);

      // El campo llega hasta el progreso; debajo quedan volumen, progreso y ayuda.
      const fieldEnd = rows - 3;
      const top = 4; // título, artista y un respiro
      const room = Math.max(4, fieldEnd - top - 1);
      // La portada es cuadrada en píxeles, no en celdas: las celdas son altas.
      // Un 75% del lugar que hay: centrada, con fondo de sobra alrededor.
      const side = Math.min(room * lineH, cols * charW * 0.86) * 0.75;
      const coverRows = Math.max(4, Math.floor(side / lineH));
      const coverCols = Math.max(4, Math.round((coverRows * lineH) / charW));
      const coverX = Math.floor((cols - coverCols) / 2);
      const coverY = top + Math.floor((room - coverRows) / 2);
      const bars = Math.max(8, Math.floor(cols / 3)); // bandas del análisis

      /* Volumen: «vol [##########] 60%». En pantallas anchas, a la derecha del
         progreso; en las angostas, en su fila, justo encima del progreso. */
      const volText = 5 + VOL_BAR + 6; // "vol [" + barra + "] 100%"
      const volWide = cols >= 70;
      const volCol = volWide ? cols - volText - 1 : Math.floor((cols - volText) / 2);
      const volRow = volWide ? rows - 2 : rows - 3;
      const x0 = (width - cols * charW) / 2;
      const cell = (col, row) => ({
        left: (x0 + col * charW) / ratio,
        top: (row * lineH) / ratio,
      });
      const at = cell(volCol, volRow);
      if (muteRef.current) {
        Object.assign(muteRef.current.style, {
          left: `${at.left}px`,
          top: `${at.top}px`,
          width: `${(3 * charW) / ratio}px`,
          height: `${lineH / ratio}px`,
        });
      }
      if (rangeRef.current) {
        const bar = cell(volCol + 4, volRow);
        Object.assign(rangeRef.current.style, {
          left: `${bar.left}px`,
          top: `${bar.top}px`,
          width: `${((VOL_BAR + 2) * charW) / ratio}px`,
          height: `${lineH / ratio}px`,
        });
      }

      layer.width = Math.ceil(coverCols * charW);
      layer.height = coverRows * lineH;

      smooth = new Array(bars).fill(0);
      grid = {
        width, height, font, charW, lineH, cols, rows, ratio, x0,
        fieldEnd, coverRows, coverCols, coverX, coverY, bars,
        volWide, volCol, volRow, volText,
      };
      lumaKey = '';
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);

    const draw = (now) => {
      raf = requestAnimationFrame(draw);
      const props = live.current;
      listen(now, props);
      const fps = props.reducedMotion ? 12 : FPS;
      if (now - last < 1000 / fps) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;

      const g = grid;
      if (!g || !g.width || !g.height) return;
      const { charW, lineH, cols, rows, x0, bars } = g;
      const playing = Boolean(props.track && props.isPlaying);

      /* ---------- Audio ---------- */
      const spectrum = playing ? readSpectrum(bars) : null;
      for (let i = 0; i < bars; i += 1) {
        const target = spectrum
          ? spectrum[i]
          : playing
            ? 0.2 + 0.18 * Math.sin(now / 380 + i * 0.45) * Math.sin(now / 1100 + i * 0.11)
            : 0.015;
        // Sube rápido y cae despacio, como un vúmetro.
        smooth[i] += (target - smooth[i]) * (target > smooth[i] ? 0.6 : 0.14);
      }
      const band = (from, to) => {
        const a = Math.floor(bars * from);
        const b = Math.max(a + 1, Math.floor(bars * to));
        let sum = 0;
        for (let i = a; i < b; i += 1) sum += smooth[i];
        return sum / (b - a);
      };
      const bass = band(0, 0.12);
      const mid = band(0.12, 0.5);
      const treble = band(0.5, 1);
      const energy = playing ? clamp(bass * 0.6 + mid * 0.3 + treble * 0.3) : 0.05;

      // Golpe de bajo: bastante por encima de su media reciente, y no seguidos.
      bassAvg += (bass - bassAvg) * 0.05;
      let kick = false;
      if (hasBeatData) {
        kick = beatPending;
        beatPending = false;
      } else {
        /* Sin datos del analizador (iPhone): el detector de siempre, sobre el
           pulso calculado. */
        kick = playing && !props.reducedMotion && bass > 0.35 && bass > bassAvg * 1.35 && now - kickAt > 220;
      }
      // 1 en el beat y cae en ~200 ms. En iPhone no hay: queda como estaba.
      const pulse = hasBeatData ? Math.exp(-(now - beatAt) / 120) : 0;
      if (kick) {
        kickAt = now;
        rings.push({ r: 0, strength: clamp(bass) });
        if (rings.length > 6) rings.shift();
      }
      const ringSpeed = Math.max(cols, rows * 2) * 0.9; // celdas por segundo
      for (const ring of rings) ring.r += ringSpeed * dt;
      while (rings.length && rings[0].r > Math.max(cols, rows * 2)) rings.shift();

      phase += dt * (props.reducedMotion ? 0.6 : 1.1 + bass * 7);

      /* El color del fondo: el vivo de la portada que suena. Si no hay (nada
         sonando, portada en blanco y negro o sin CORS), el acento de la página. */
      if (now - accentAt > 500) {
        accentAt = now;
        accent =
          getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || INK;
      }
      const tint = (props.track && cover.current.vivid) || accent;

      /* ---------- Fondo y campo ---------- */
      context.globalAlpha = 1;
      context.globalCompositeOperation = 'source-over';
      context.fillStyle = BG;
      context.fillRect(0, 0, g.width, g.height);
      context.font = `${g.font}px ${FONT}`;
      context.textBaseline = 'top';

      const hasCover = Boolean(props.track);
      const { coverX, coverY, coverCols, coverRows } = g;
      const cx = coverX + coverCols / 2;
      const cy = coverY + coverRows / 2;
      const aspect = lineH / charW; // una fila mide esto en columnas
      const reach = Math.max(cols, rows * aspect) * 0.55;

      const pattern = BACKGROUNDS[background.current.index];
      const key = `${pattern.id}:${cols}x${g.fieldEnd}`;
      if (key !== bgKey) {
        bgKey = key;
        bgState = pattern.init(cols, g.fieldEnd);
      }
      const frame = {
        now,
        // Con «reducir movimiento», lo que se desplaza solo va más despacio.
        dt: dt * (props.reducedMotion ? 0.4 : 1),
        t: phase,
        bass,
        mid,
        treble,
        energy,
        kick,
        pulse,
        rings,
        cols,
        rows: g.fieldEnd,
        cx,
        cy,
        aspect,
        reach,
        coverR: coverCols / 2,
        title: props.track?.title || null,
        artist: props.track?.artistLine || null,
      };
      pattern.step(bgState, frame);

      /* El puntero deforma el fondo, no la portada: alrededor de él cada celda
         lee el fondo de un punto más cercano al centro (una lupa), y si se
         mueve rápido ese punto además gira (un remolino). Se enciende al
         moverlo y se apaga suave cuando se queda quieto o sale del lienzo. */
      const hand = pointer.current;
      const wanted = hand.inside && now - hand.at < 1500 ? 1 : 0;
      warp += (wanted - warp) * (wanted > warp ? 0.35 : 0.06);
      hand.speed *= 0.9;
      const mx = (hand.x * g.ratio - x0) / charW;
      const my = (hand.y * g.ratio) / lineH;
      const radius = clamp(cols * 0.09, 8, 16); // en columnas
      const swirl = props.reducedMotion ? 0 : clamp(hand.speed / 900, 0, 1.4);

      /* Tres capas por fila: tenue, normal y fuerte (la cresta de una colina,
         las letras de «letra»). Entra con un fundido corto. */
      const fadeIn = clamp((now - background.current.at) / 700);
      for (let y = 0; y < g.fieldEnd; y += 1) {
        let low = '';
        let dim = '';
        let strong = '';
        for (let x = 0; x < cols; x += 1) {
          if (hasCover && y >= coverY - 1 && y < coverY + coverRows + 1 && x >= coverX - 2 && x < coverX + coverCols + 2) {
            low += ' ';
            dim += ' ';
            strong += ' ';
            continue;
          }
          let sx = x;
          let sy = y;
          if (warp > 0.01) {
            const ox = x - mx;
            const oy = (y - my) * aspect;
            const dist = Math.sqrt(ox * ox + oy * oy);
            if (dist < radius) {
              const k = (1 - dist / radius) ** 2 * warp;
              const lens = 1 - k * 0.7;
              const turn = swirl * k * 2.2;
              const cos = Math.cos(turn);
              const sin = Math.sin(turn);
              const rx = (ox * cos - oy * sin) * lens;
              const ry = (ox * sin + oy * cos) * lens;
              sx = Math.min(cols - 1, Math.max(0, Math.round(mx + rx)));
              sy = Math.min(g.fieldEnd - 1, Math.max(0, Math.round(my + ry / aspect)));
            }
          }
          const cell = pattern.cell(bgState, sx, sy, frame);
          if (isBright(cell)) {
            low += ' ';
            dim += ' ';
            strong += cell[1];
          } else if (isFaint(cell)) {
            low += cell[1];
            dim += ' ';
            strong += ' ';
          } else {
            low += ' ';
            dim += cell;
            strong += ' ';
          }
        }
        context.fillStyle = tint;
        if (low.trim()) {
          // Apenas se enciende con el beat: es textura, no tiene que tapar nada.
          context.globalAlpha = clamp(0.2 + pulse * 0.12) * fadeIn;
          context.fillText(low, x0, y * lineH);
        }
        if (dim.trim()) {
          // Todo el fondo se enciende en cada beat.
          context.globalAlpha = clamp(0.55 + pulse * 0.4) * fadeIn;
          context.fillText(dim, x0, y * lineH);
        }
        if (strong.trim()) {
          context.globalAlpha = 0.95 * fadeIn;
          context.fillText(strong, x0, y * lineH);
        }
      }

      /* ---------- Portada ---------- */
      if (hasCover) {
        const image = cover.current.image;
        const key = image ? `${cover.current.url}:${coverCols}x${coverRows}` : '';
        if (key && key !== lumaKey) {
          lumaKey = key;
          luma = sampleLuma(image, coverCols, coverRows);
        }
        const lum = image ? luma : null;

        layerContext.clearRect(0, 0, layer.width, layer.height);
        layerContext.globalCompositeOperation = 'source-over';
        layerContext.font = `${g.font}px ${FONT}`;
        layerContext.textBaseline = 'top';
        layerContext.fillStyle = '#fff';

        // Quieta: solo la luz de cada trozo de la portada, sin nada del audio.
        for (let y = 0; y < coverRows; y += 1) {
          let row = '';
          for (let x = 0; x < coverCols; x += 1) {
            const base = lum ? lum[y * coverCols + x] : 0.35 + 0.25 * Math.sin(x * 0.3) * Math.cos(y * 0.4);
            row += RAMP[Math.floor(clamp(base * 0.95) * (RAMP.length - 1))];
          }
          layerContext.fillText(row, 0, y * lineH);
        }

        const left = x0 + coverX * charW;
        const topPx = coverY * lineH;
        if (image && lum) {
          layerContext.globalCompositeOperation = 'source-in';
          layerContext.drawImage(image, 0, 0, layer.width, layer.height);
          context.globalAlpha = 1;
        } else {
          layerContext.globalCompositeOperation = 'source-in';
          layerContext.fillStyle = tint;
          layerContext.fillRect(0, 0, layer.width, layer.height);
          context.globalAlpha = 0.85;
        }
        context.drawImage(layer, left, topPx);

        // Marco fino alrededor, del color del acento.
        context.globalAlpha = 0.5;
        context.fillStyle = tint;
        const edge = `+${'-'.repeat(coverCols + 2)}+`;
        context.fillText(edge, left - 2 * charW, (coverY - 1) * lineH);
        context.fillText(edge, left - 2 * charW, (coverY + coverRows) * lineH);
        for (let y = 0; y < coverRows; y += 1) {
          context.fillText('|', left - 2 * charW, (coverY + y) * lineH);
          context.fillText('|', left + (coverCols + 1) * charW, (coverY + y) * lineH);
        }
      } else {
        // Nada sonando: un cartel en el medio del campo.
        const inner = 34;
        const boxed = (text) => {
          const pad = inner - text.length;
          return `|${' '.repeat(Math.floor(pad / 2))}${text}${' '.repeat(Math.ceil(pad / 2))}|`;
        };
        const edge = `+${'-'.repeat(inner)}+`;
        const lines = [edge, boxed(''), boxed('nada sonando'), boxed(''), boxed('[espacio] o tocá: reproducir'), boxed(''), edge];
        const y0 = Math.floor(g.fieldEnd / 2 - lines.length / 2);
        context.globalAlpha = 1;
        context.fillStyle = BG;
        const boxX = x0 + Math.floor((cols - edge.length) / 2) * charW;
        context.fillRect(boxX, y0 * lineH, edge.length * charW, lines.length * lineH);
        context.fillStyle = INK;
        lines.forEach((line, i) => context.fillText(center(line, cols), x0, (y0 + i) * lineH));
      }

      /* ---------- Título ---------- */
      context.globalAlpha = 1;
      context.fillStyle = INK;
      const corner = ` /ascii · ${pattern.label}`;
      context.fillText(corner, x0, lineH * 0.5);
      if (props.sourceName) {
        // Termina antes de la esquina, donde va el botón de salir.
        const room = Math.max(0, cols - corner.length - 2 - 6);
        const label = props.sourceName.length > room ? `${props.sourceName.slice(0, room - 1)}…` : props.sourceName;
        context.globalAlpha = 0.5;
        context.fillText(label.padStart(room), x0 + (corner.length + 2) * charW, lineH * 0.5);
      }
      if (props.track) {
        /* Justo encima del marco de la portada, pegados a ella. Se limpia el
           campo detrás de cada línea para que los puntos no la ensucien. */
        const titleRow = Math.max(1, coverY - 3);
        const lines = [
          [props.track.title.toUpperCase(), 1],
          [props.track.artistLine || '', 0.6],
        ];
        lines.forEach(([text, alpha], i) => {
          const line = center(text, cols);
          const start = line.length - line.trimStart().length;
          const y = (titleRow + i) * lineH;
          context.globalAlpha = 1;
          context.fillStyle = BG;
          context.fillRect(x0 + (start - 1) * charW, y, (line.trim().length + 2) * charW, lineH);
          context.globalAlpha = alpha;
          context.fillStyle = INK;
          context.fillText(line, x0, y);
        });
      }

      /* ---------- Progreso y ayuda ---------- */
      context.globalAlpha = 0.85;
      context.fillStyle = INK;
      const total = props.duration || 30;
      const at = props.track ? position.current : 0;
      const status = playing ? ' > ' : ' || ';
      const left = `${status}${formatSeconds(at)} [`;
      const right = `] ${formatSeconds(total)} `;
      const span = Math.max(4, cols - left.length - right.length - (g.volWide ? g.volText + 2 : 0));
      const done = Math.round(clamp(at / total) * span);
      const bar = '#'.repeat(done) + '.'.repeat(span - done);
      context.fillText(left + bar + right, x0, (rows - 2) * lineH);

      const level = props.muted ? 0 : clamp(props.volume ?? 1);
      const filled = Math.round(level * VOL_BAR);
      const volume = `${props.muted ? 'mut' : 'vol'} [${'#'.repeat(filled)}${'.'.repeat(VOL_BAR - filled)}] ${String(Math.round(level * 100)).padStart(3)}%`;
      context.globalAlpha = props.muted ? 0.5 : 0.85;
      context.fillText(volume, x0 + g.volCol * charW, g.volRow * lineH);

      context.globalAlpha = 0.4;
      const touch = window.matchMedia?.('(hover: none)').matches;
      const help = touch
        ? 'tocá para pausar · [x] para salir'
        : '[espacio] pausa · [n] [p] otra · [<-] [->] 5 s · [+] [-] [m] volumen · [b] fondo · [a] o [esc] salir';
      context.fillText(center(help, cols), x0, (rows - 1) * lineH);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return (
    <div className="ascii" role="dialog" aria-modal="true" aria-label="Visualizador ASCII">
      <canvas
        ref={canvasRef}
        className="ascii__canvas"
        onClick={onToggle}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        aria-label={track ? `${track.title} — ${track.artistLine}` : 'Nada sonando'}
      />
      <button
        ref={muteRef}
        type="button"
        className="ascii__mute"
        onClick={onToggleMute}
        aria-label={muted ? 'Activar el sonido' : 'Silenciar'}
        aria-pressed={muted}
      />
      <input
        ref={rangeRef}
        type="range"
        className="ascii__range"
        min="0"
        max="1"
        step="0.01"
        value={muted ? 0 : volume}
        onChange={(event) => onVolume(Number(event.target.value))}
        aria-label="Volumen"
        aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
      />
      <button ref={closeRef} type="button" className="ascii__close" onClick={onClose}>
        [x]
      </button>
    </div>
  );
}
