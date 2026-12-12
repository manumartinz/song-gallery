import { useEffect, useRef } from 'react';
import { readBeatEnergy, readSpectrum } from '../lib/analyser.js';
import { BACKGROUNDS, bright, isBright, isFaint } from '../lib/asciiBackgrounds.js';
import { coverPalette, PALETTE_SIZE, vividColor } from '../lib/color.js';
import { formatSeconds } from '../lib/format.js';

/**
 * /ascii: la canción que suena, dibujada con caracteres y movida por el audio.
 *
 *  - En el centro, la portada en ASCII: cada celda elige su carácter por la
 *    luz de ese trozo de la portada, y el color sale de la propia portada.
 *    Los graves la recorren en ondas desde el centro y los agudos la cortan
 *    en filas corridas. El beat, en cambio, es solo del fondo: la portada no
 *    destella ni crece con el golpe.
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
const BG = '#0e0e13'; // un poco más claro que el negro de la página
const INK = '#f4f1ea';

const VOL_BAR = 10; // celdas de la barra de volumen
// La ola del clic: cuánto dura (s), qué tan ancha es su cresta y cuánto empuja (celdas).
const RIPPLE_LIFE = 1.8;
const RIPPLE_W = 4;
const RIPPLE_AMP = 2.6;
const RIPPLE_RAMP = '.:-=+';

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
// Ruido determinista por fila y tiempo: para los cortes de la portada.
const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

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

/* Sin nada sonando: la firma, gigante y en arcoíris sobre «letra», latiendo
   a un pulso inventado (120 por minuto) para que la pantalla no quede muerta. */
const IDLE_NAME = 'Manu A. Martínez';
/* /ascii?poster: solo el campo, sin controles ni textos. Es de donde sale la
   imagen de previsualización del sitio (public/og-ascii.png). */
const POSTER = typeof location !== 'undefined' && new URLSearchParams(location.search).has('poster');
const IDLE_BEAT_MS = 500;
const IDLE_BACKGROUND = BACKGROUNDS.find((b) => b.id === 'letra') || BACKGROUNDS[0];

// El tinte por zonas, al azar en cada canción.
const randomStyle = () => ({ tint: Math.random() < 0.5 });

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
  onPrev,
  onNext,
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
  const pointer = useRef({ x: 0, y: 0, at: -Infinity, inside: false, speed: 0, vx: 0, vy: 0 });
  const onPointerMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const p = pointer.current;
    const now = performance.now();
    const dt = Math.max(1, now - p.at);
    const dx = p.inside ? x - p.x : 0;
    const dy = p.inside ? y - p.y : 0;
    // Velocidad en px/s, suavizada: de ella salen el remolino y el arrastre.
    p.speed += ((Math.hypot(dx, dy) / dt) * 1000 - p.speed) * 0.3;
    p.vx += ((dx / dt) * 1000 - p.vx) * 0.3;
    p.vy += ((dy / dt) * 1000 - p.vy) * 0.3;
    Object.assign(p, { x, y, at: now, inside: true, mouse: event.pointerType === 'mouse' });
  };
  const onPointerLeave = () => {
    pointer.current.inside = false;
  };
  // Cada clic o toque suelta una ola desde ese punto (en píxeles CSS).
  const ripples = useRef([]);
  // Dónde está la portada, en píxeles CSS: un clic ahí pausa.
  const coverBox = useRef(null);
  /* Al tacto, como las historias: el tercio izquierdo vuelve a la anterior,
     el derecho pasa a la siguiente y el centro pausa. Con el mouse, el clic
     hace una ola y solo pausa si cae sobre la portada (o arranca, si no suena
     nada). Arrastrar (deformar el fondo) no cuenta como toque. */
  const press = useRef(null);
  const onPointerDown = (event) => {
    press.current = { x: event.clientX, y: event.clientY, type: event.pointerType };
    const rect = event.currentTarget.getBoundingClientRect();
    ripples.current.push({ x: event.clientX - rect.left, y: event.clientY - rect.top, at: performance.now() });
    if (ripples.current.length > 6) ripples.current.shift();
  };
  const onTap = (event) => {
    const p = press.current;
    press.current = null;
    if (p && Math.hypot(event.clientX - p.x, event.clientY - p.y) > 12) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (p && p.type !== 'mouse' && track) {
      const at = (event.clientX - rect.left) / rect.width;
      if (at < 0.3) return onPrev?.();
      if (at > 0.7) return onNext?.();
    }
    if (p && p.type === 'mouse' && track) {
      const box = coverBox.current;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const onCover = box && x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height;
      if (!onCover) return;
    }
    onToggle();
  };
  const cover = useRef({ url: null, image: null });
  /* Cómo se relaciona la portada con el fondo:
       fondo  -> siempre: la portada gigante en ASCII fino, con sus colores,
                 detrás del fondo animado, como una capa lejana.
       tinte  -> cada zona del fondo toma el color de la parte de la portada
                 que tiene más cerca, como si la portada se derramara.
     El tinte se sortea con cada canción, como cambian los fondos. */
  const modes = useRef(randomStyle());
  // El fondo: cuál toca y cuándo cambió, para el fundido de entrada.
  const background = useRef({ index: Math.floor(Math.random() * BACKGROUNDS.length), at: -Infinity });
  const nextBackground = () => {
    const current = background.current;
    background.current = { index: (current.index + 1) % BACKGROUNDS.length, at: performance.now() };
  };
  const lastTrackId = useRef(track?.id || null);
  useEffect(() => {
    const id = track?.id || null;
    if (id && lastTrackId.current && id !== lastTrackId.current) {
      nextBackground();
      modes.current = randomStyle();
    }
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
      if (!cancelled) {
        cover.current = { url: artUrl, image, vivid: vividColor(image), palette: coverPalette(image) };
      }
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
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key === 'b') nextBackground();      }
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
    // El fondo se escribe en blanco aquí y después se tiñe de un golpe.
    const field = document.createElement('canvas');
    const fieldContext = field.getContext('2d');
    // El mapa de color del tinte por zonas, chico: la GPU lo estira suave.
    const tintMap = document.createElement('canvas');
    let tintKey = '';
    let deepKey = '';
    const deep = document.createElement('canvas');
    let deepOk = false;
    let closeColor = '';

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
    let idleBeatAt = -Infinity;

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
    /* La portada tiene su propio audio, más lento que el del fondo: graves y
       energía que suben y bajan sin saltos, y cada celda que se acerca a su
       valor nuevo de a poco en vez de cambiar de carácter de golpe. */
    let coverBass = 0;
    let coverMid = 0;
    let coverEnergy = 0;
    let coverPhase = 0;
    let coverVals = null;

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

      const x0 = (width - cols * charW) / 2;
      const volText = 5 + VOL_BAR + 6; // «vol [##########] 100%»

      /* Los controles de abajo: volumen, progreso y ayuda.
         - En la computadora, en la grilla del campo y a todo lo ancho: el
           volumen a la derecha del progreso (o en su fila, si no entra).
         - En el teléfono el campo baja a 8 px y así no se leían ni se podían
           tocar: llevan su propia letra, más grande, y van centrados, con el
           volumen en su fila encima del progreso si no entra al lado. */
      const mobile = canvas.clientWidth <= 720;
      let ctl;
      if (mobile) {
        const ctlFont = clamp(Math.round(canvas.clientWidth / 30), 12, 15) * ratio;
        context.font = `${ctlFont}px ${FONT}`;
        const ctlCharW = context.measureText('M').width;
        const ctlLineH = Math.round(ctlFont * 1.5);
        const ctlCols = Math.floor(width / ctlCharW);
        const blockCols = Math.min(ctlCols - 2, 72);
        const blockX0 = (width - blockCols * ctlCharW) / 2;
        const volWide = blockCols >= 60;
        const helpY = height - Math.round(ctlLineH * 0.4) - ctlLineH; // con aire abajo
        const progY = helpY - ctlLineH;
        const volY = volWide ? progY : progY - ctlLineH;
        ctl = {
          ctlFont, ctlCharW, ctlLineH, ctlCols, blockCols, blockX0, volWide, helpY, progY, volY,
          ctlX0: (width - ctlCols * ctlCharW) / 2,
          volX: volWide ? blockX0 + (blockCols - volText) * ctlCharW : (width - volText * ctlCharW) / 2,
        };
        context.font = `${font}px ${FONT}`;
      } else {
        const volWide = cols >= 70;
        ctl = {
          ctlFont: font, ctlCharW: charW, ctlLineH: lineH, ctlCols: cols, blockCols: cols,
          ctlX0: x0, blockX0: x0, volWide,
          helpY: (rows - 1) * lineH,
          progY: (rows - 2) * lineH,
          volY: (volWide ? rows - 2 : rows - 3) * lineH,
          volX: x0 + (volWide ? cols - volText - 1 : Math.floor((cols - volText) / 2)) * charW,
        };
      }
      const { ctlCharW, ctlLineH, volX, volY } = ctl;

      // El campo llega hasta una fila antes de los controles.
      const fieldEnd = POSTER ? rows : mobile ? Math.max(8, Math.floor(volY / lineH) - 1) : rows - 3;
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

      /* El botón de silencio y el range de verdad, invisibles sobre «vol» y la
         barra. En el teléfono, al menos 40 px de alto y centrados en la fila:
         es lo que pide un dedo, aunque la fila mida menos. */
      const hit = mobile ? Math.max(ctlLineH / ratio, 40) : ctlLineH / ratio;
      const hitTop = (volY + ctlLineH / 2) / ratio - hit / 2;
      if (muteRef.current) {
        Object.assign(muteRef.current.style, {
          left: `${volX / ratio}px`,
          top: `${hitTop}px`,
          width: `${(3 * ctlCharW) / ratio}px`,
          height: `${hit}px`,
        });
      }
      if (rangeRef.current) {
        Object.assign(rangeRef.current.style, {
          left: `${(volX + 4 * ctlCharW) / ratio}px`,
          top: `${hitTop}px`,
          width: `${((VOL_BAR + 2) * ctlCharW) / ratio}px`,
          height: `${hit}px`,
        });
      }

      coverBox.current = {
        left: (x0 + coverX * charW) / ratio,
        top: (coverY * lineH) / ratio,
        width: (coverCols * charW) / ratio,
        height: (coverRows * lineH) / ratio,
      };
      coverVals = null;

      layer.width = Math.ceil(coverCols * charW);
      layer.height = coverRows * lineH;
      field.width = width;
      field.height = height;

      smooth = new Array(bars).fill(0);
      grid = {
        width, height, font, charW, lineH, cols, rows, ratio, x0,
        fieldEnd, coverRows, coverCols, coverX, coverY, bars,
        ...ctl, volText, mobile,
      };
      lumaKey = '';
      tintKey = '';
      deepKey = '';
    };
    measure();

    /* Tinte por zonas: cada punto del fondo toma el color del punto de la
       portada más cercano. Fuera de la portada eso es su borde estirado hacia
       afuera, que es lo que da la sensación de que se derrama. */
    const buildTintMap = (g, palette) => {
      const w = 64;
      const fieldH = g.fieldEnd * g.lineH;
      const h = Math.max(8, Math.round((w * fieldH) / (g.cols * g.charW)));
      tintMap.width = w;
      tintMap.height = h;
      const tintContext = tintMap.getContext('2d');
      const image = tintContext.createImageData(w, h);
      for (let j = 0; j < h; j += 1) {
        for (let i = 0; i < w; i += 1) {
          const col = ((i + 0.5) / w) * g.cols;
          const row = ((j + 0.5) / h) * g.fieldEnd;
          const u = clamp((col - g.coverX) / g.coverCols);
          const v = clamp((row - g.coverY) / g.coverRows);
          const from = (Math.min(PALETTE_SIZE - 1, Math.floor(v * PALETTE_SIZE)) * PALETTE_SIZE +
            Math.min(PALETTE_SIZE - 1, Math.floor(u * PALETTE_SIZE))) * 4;
          const to = (j * w + i) * 4;
          image.data[to] = palette[from];
          image.data[to + 1] = palette[from + 1];
          image.data[to + 2] = palette[from + 2];
          image.data[to + 3] = 255;
        }
      }
      tintContext.putImageData(image, 0, 0);
    };

    /* La capa del fondo de todo: la portada a pantalla completa, centrada en la
       de verdad y hecha igual que ella: la misma grilla, la misma letra y la
       misma escala de caracteres, cada uno con el color de la portada en ese
       punto. Se arma una vez por portada y tamaño; cada cuadro solo se estampa. */
    const buildDeep = (g, image) => {
      const fieldH = g.fieldEnd * g.lineH;
      deep.width = g.width;
      deep.height = fieldH;
      const out = deep.getContext('2d');
      out.clearRect(0, 0, deep.width, deep.height);
      out.font = `${g.font}px ${FONT}`;
      out.textBaseline = 'top';
      // La portada gigante, en píxeles de pantalla, centrada en la real.
      const side = Math.max(g.width, fieldH) * 1.05;
      const cx = g.x0 + (g.coverX + g.coverCols / 2) * g.charW;
      const cy = (g.coverY + g.coverRows / 2) * g.lineH;
      const left = cx - side / 2;
      const top = cy - side / 2;
      const small = document.createElement('canvas');
      small.width = g.cols;
      small.height = g.fieldEnd;
      const sc = small.getContext('2d', { willReadFrequently: true });
      sc.drawImage(image, (left - g.x0) / g.charW, top / g.lineH, side / g.charW, side / g.lineH);
      let data;
      try {
        data = sc.getImageData(0, 0, g.cols, g.fieldEnd).data;
      } catch {
        return false; // sin CORS no hay cómo leerla
      }
      out.fillStyle = '#fff';
      for (let y = 0; y < g.fieldEnd; y += 1) {
        let row = '';
        for (let x = 0; x < g.cols; x += 1) {
          const o = (y * g.cols + x) * 4;
          const l = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
          // Como la portada en reposo (sin música que la empuje).
          row += RAMP[Math.floor(clamp(l * 0.75) * (RAMP.length - 1))];
        }
        out.fillText(row, g.x0, y * g.lineH);
      }
      out.globalCompositeOperation = 'source-in';
      out.drawImage(image, left, top, side, side);
      out.globalCompositeOperation = 'source-over';
      // Debajo de la portada de verdad no va nada: asomaría entre sus letras.
      out.clearRect(g.x0 + g.coverX * g.charW, g.coverY * g.lineH, g.coverCols * g.charW, g.coverRows * g.lineH);
      return true;
    };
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
      const idle = !props.track;
      const alive = playing || idle; // se mueve como si sonara algo

      /* ---------- Audio ---------- */
      const spectrum = playing ? readSpectrum(bars) : null;
      for (let i = 0; i < bars; i += 1) {
        const target = spectrum
          ? spectrum[i]
          : alive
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
      const energy = alive ? clamp(bass * 0.6 + mid * 0.3 + treble * 0.3) : 0.05;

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
      if (idle && !props.reducedMotion && now - idleBeatAt > IDLE_BEAT_MS) {
        idleBeatAt = now;
        kick = true;
      }
      // 1 en el beat y cae en ~200 ms. En iPhone no hay: queda como estaba.
      const pulse = idle
        ? Math.exp(-(now - idleBeatAt) / 120)
        : hasBeatData
          ? Math.exp(-(now - beatAt) / 120)
          : 0;
      if (kick) {
        kickAt = now;
        rings.push({ r: 0, strength: clamp(bass) });
        if (rings.length > 6) rings.shift();
      }
      const ringSpeed = Math.max(cols, rows * 2) * 0.9; // celdas por segundo
      for (const ring of rings) ring.r += ringSpeed * dt;
      while (rings.length && rings[0].r > Math.max(cols, rows * 2)) rings.shift();

      phase += dt * (props.reducedMotion ? 0.6 : 1.1 + bass * 7);
      coverBass += (bass - coverBass) * 0.1;
      coverMid += (mid - coverMid) * 0.1;
      coverEnergy += (energy - coverEnergy) * 0.08;
      coverPhase += dt * (props.reducedMotion ? 0.3 : 0.9 + coverBass * 2.2);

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

      const pattern = idle ? IDLE_BACKGROUND : BACKGROUNDS[background.current.index];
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
        cover: hasCover, // si hay portada en el centro (los fondos pueden esquivarla)
        mobile: g.mobile, // pantalla de teléfono (720 px o menos)
        title: props.track?.title || IDLE_NAME,
        artist: props.track?.artistLine || null,
      };
      pattern.step(bgState, frame);

      /* El puntero deforma el fondo, no la portada: alrededor de él cada celda
         lee el fondo de un punto más cercano al centro (una lupa), y si se
         mueve rápido ese punto además gira (un remolino). Se enciende al
         moverlo y se apaga suave cuando se queda quieto o sale del lienzo. */
      const hand = pointer.current;
      const wanted = hand.inside && now - hand.at < 2200 ? 1 : 0;
      warp += (wanted - warp) * (wanted > warp ? 0.35 : 0.05);
      hand.speed *= 0.9;
      hand.vx *= 0.9;
      hand.vy *= 0.9;
      const mx = (hand.x * g.ratio - x0) / charW;
      const my = (hand.y * g.ratio) / lineH;
      const radius = clamp(cols * 0.15, 10, 28); // en columnas
      const swirl = props.reducedMotion ? 0 : clamp(hand.speed / 600, 0, 2.2);
      /* Arrastre: cada celda cerca del puntero muestra lo que había detrás de
         él, así el fondo se va pegado al mouse en la dirección en que se mueve. */
      const dragMax = radius * 0.6;
      const dragX = props.reducedMotion ? 0 : clamp(((hand.vx * g.ratio) / charW) * 0.06, -dragMax, dragMax);
      const dragY = props.reducedMotion ? 0 : clamp(((hand.vy * g.ratio) / lineH) * 0.06, -dragMax / aspect, dragMax / aspect);

      // Las olas de los clics, en celdas: centro, radio de la cresta y fuerza.
      const waves = [];
      ripples.current = ripples.current.filter((r) => now - r.at < RIPPLE_LIFE * 1000);
      if (!props.reducedMotion) {
        const rippleSpeed = Math.max(cols, g.fieldEnd * aspect) * 0.55; // columnas por segundo
        for (const r of ripples.current) {
          const age = (now - r.at) / 1000;
          waves.push({
            x: (r.x * g.ratio - x0) / charW,
            y: (r.y * g.ratio) / lineH,
            r: age * rippleSpeed,
            fade: (1 - age / RIPPLE_LIFE) ** 1.5,
          });
        }
      }
      /* Dónde cae la ola en (x, y): corre el punto de donde se lee la celda
         (hacia afuera en la cresta, hacia adentro en el valle) y deja en
         `rippleCrest` cuánto de cresta hay ahí, de 0 a 1. */
      let rippleX = 0;
      let rippleY = 0;
      let rippleCrest = 0;
      const ripple = (x, y) => {
        rippleX = x;
        rippleY = y;
        rippleCrest = 0;
        for (const w of waves) {
          const ox = x - w.x;
          const oy = (y - w.y) * aspect;
          const d = Math.sqrt(ox * ox + oy * oy) || 1;
          const off = d - w.r;
          if (off <= -RIPPLE_W || off >= RIPPLE_W) continue;
          const push = Math.sin((off / RIPPLE_W) * Math.PI) * w.fade * RIPPLE_AMP;
          rippleX -= (ox / d) * push;
          rippleY -= ((oy / d) * push) / aspect;
          rippleCrest = Math.max(rippleCrest, (1 - Math.abs(off) / RIPPLE_W) * w.fade);
        }
      };

      const mode = modes.current;
      const palette = props.track ? cover.current.palette : null;
      const useTint = mode.tint && palette;
      if (useTint) {
        const key = `${cover.current.url}:${cols}x${g.fieldEnd}`;
        if (key !== tintKey) {
          tintKey = key;
          buildTintMap(g, palette);
        }
      }
      const coverImage = props.track ? cover.current.image : null;
      let hasDeep = false;
      if (coverImage) {
        const key = `${cover.current.url}:${cols}x${g.fieldEnd}`;
        if (key !== deepKey) {
          deepKey = key;
          deepOk = buildDeep(g, coverImage);
        }
        hasDeep = deepOk;
      }

      fieldContext.globalCompositeOperation = 'source-over';
      fieldContext.clearRect(0, 0, field.width, field.height);
      fieldContext.font = `${g.font}px ${FONT}`;
      fieldContext.textBaseline = 'top';
      fieldContext.fillStyle = '#fff';

      /* Tres capas por fila: tenue, normal y fuerte (la cresta de una colina,
         las letras de «letra»). Entra con un fundido corto. */
      const fadeIn = clamp((now - background.current.at) / 700);
      for (let y = 0; y < g.fieldEnd; y += 1) {
        let low = '';
        let dim = '';
        let strong = '';
        for (let x = 0; x < cols; x += 1) {
          if (hasCover && y >= coverY && y < coverY + coverRows && x >= coverX && x < coverX + coverCols) {
            low += ' ';
            dim += ' ';
            strong += ' ';
            continue;
          }
          let fx = x;
          let fy = y;
          if (warp > 0.01) {
            const ox = x - mx;
            const oy = (y - my) * aspect;
            const dist = Math.sqrt(ox * ox + oy * oy);
            if (dist < radius) {
              const k = (1 - dist / radius) ** 2 * warp;
              const lens = 1 - k * 0.85;
              const turn = swirl * k * 2.6;
              const cos = Math.cos(turn);
              const sin = Math.sin(turn);
              const rx = (ox * cos - oy * sin) * lens;
              const ry = (ox * sin + oy * cos) * lens;
              fx = mx + rx - dragX * k;
              fy = my + ry / aspect - dragY * k;
            }
          }
          let crest = 0;
          if (waves.length) {
            ripple(fx, fy);
            fx = rippleX;
            fy = rippleY;
            crest = rippleCrest;
          }
          const sx = Math.min(cols - 1, Math.max(0, Math.round(fx)));
          const sy = Math.min(g.fieldEnd - 1, Math.max(0, Math.round(fy)));
          let cell = pattern.cell(bgState, sx, sy, frame);
          // En la cresta de una ola el fondo se enciende, y donde no había nada aparece.
          if (crest > 0.35) {
            const ch = cell[cell.length - 1];
            cell = ch === ' ' ? RIPPLE_RAMP[Math.floor(crest * (RIPPLE_RAMP.length - 1))] : crest > 0.6 ? bright(ch) : ch;
          }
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
        if (low.trim()) {
          // Apenas se enciende con el beat: es textura, no tiene que tapar nada.
          // Sin nada sonando el muro va más apagado: manda el nombre.
          fieldContext.globalAlpha = clamp(0.2 + pulse * 0.12) * fadeIn * (idle ? 0.4 : 1);
          fieldContext.fillText(low, x0, y * lineH);
        }
        if (dim.trim()) {
          // Todo el fondo se enciende en cada beat.
          fieldContext.globalAlpha = clamp(0.55 + pulse * 0.4) * fadeIn;
          fieldContext.fillText(dim, x0, y * lineH);
        }
        if (strong.trim()) {
          fieldContext.globalAlpha = 0.95 * fadeIn;
          fieldContext.fillText(strong, x0, y * lineH);
        }
      }

      // Teñir el fondo entero de una vez: por zonas con la portada, o liso.
      fieldContext.globalAlpha = 1;
      fieldContext.globalCompositeOperation = 'source-in';
      if (idle) {
        // Arcoíris en diagonal que va corriendo de color.
        const w = cols * charW;
        const h = g.fieldEnd * lineH;
        const rainbow = fieldContext.createLinearGradient(x0, 0, x0 + w, h * 0.6);
        const base = (now / 25) % 360;
        for (let i = 0; i <= 6; i += 1) {
          // Apagado: un arcoíris que se nota pero no encandila.
          rainbow.addColorStop(i / 6, `hsl(${(base + i * 60) % 360}, 45%, 52%)`);
        }
        fieldContext.fillStyle = rainbow;
        fieldContext.fillRect(0, 0, field.width, field.height);
      } else if (useTint) {
        fieldContext.imageSmoothingEnabled = true;
        fieldContext.drawImage(tintMap, x0, 0, cols * charW, g.fieldEnd * lineH);
      } else {
        fieldContext.fillStyle = tint;
        fieldContext.fillRect(0, 0, field.width, field.height);
      }
      fieldContext.globalCompositeOperation = 'source-over';
      // Al fondo de todo, la portada gigante; apenas late con el beat.
      if (hasDeep) {
        context.globalAlpha = clamp(0.15 + pulse * 0.05) * fadeIn;
        context.drawImage(deep, 0, 0);
      }
      context.globalAlpha = 1;
      context.drawImage(field, 0, 0);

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

        /* Primero el valor de cada celda con la música, y que se acerque de a
           poco al nuevo: así la portada respira en vez de titilar. */
        const cells = coverCols * coverRows;
        const fresh = !coverVals || coverVals.length !== cells;
        if (fresh) coverVals = new Float32Array(cells);
        const ease = props.reducedMotion ? 1 : 0.28;
        for (let y = 0; y < coverRows; y += 1) {
          for (let x = 0; x < coverCols; x += 1) {
            const i = y * coverCols + x;
            const dx = x - coverCols / 2;
            const dy = (y - coverRows / 2) * aspect;
            const d = Math.sqrt(dx * dx + dy * dy);
            const base = lum ? lum[i] : 0.35 + 0.25 * Math.sin(x * 0.3) * Math.cos(y * 0.4);
            const wave = props.reducedMotion ? 0 : Math.sin(d * 0.3 - coverPhase) * coverBass * 0.22;
            const target = clamp(base * (0.78 + coverEnergy * 0.4) + wave + coverMid * 0.06);
            coverVals[i] = fresh ? target : coverVals[i] + (target - coverVals[i]) * ease;
          }
        }

        const tick = Math.floor(now / 180);
        for (let y = 0; y < coverRows; y += 1) {
          let row = '';
          for (let x = 0; x < coverCols; x += 1) {
            // La ola de un clic también cruza la portada: la ondula y la enciende.
            let v;
            if (waves.length) {
              ripple(coverX + x, coverY + y);
              const sx = Math.min(coverCols - 1, Math.max(0, Math.round(rippleX - coverX)));
              const sy = Math.min(coverRows - 1, Math.max(0, Math.round(rippleY - coverY)));
              v = clamp(coverVals[sy * coverCols + sx] + rippleCrest * 0.35);
            } else {
              v = coverVals[y * coverCols + x];
            }
            row += RAMP[Math.floor(v * (RAMP.length - 1))];
          }
          // Los agudos corren de lado alguna fila suelta, poco y no muy seguido.
          let shift = 0;
          if (!props.reducedMotion && playing && hash(y, tick) < treble * 0.08) {
            shift = Math.round((hash(y + 7, tick) - 0.5) * 2 * (1 + treble * 4));
          }
          if (shift) {
            // Sin marco ni margen, correrla dejaría un hueco negro en el borde:
            // la fila da la vuelta.
            const k = ((shift % row.length) + row.length) % row.length;
            row = row.slice(row.length - k) + row.slice(0, row.length - k);
            shift = 0;
          }
          layerContext.fillText(row, shift * charW, y * lineH);
        }

        const left = x0 + coverX * charW;
        const topPx = coverY * lineH;
        if (image && lum) {
          layerContext.globalCompositeOperation = 'source-in';
          layerContext.drawImage(image, 0, 0, layer.width, layer.height);
          context.globalAlpha = clamp(0.8 + coverEnergy * 0.4);
        } else {
          layerContext.globalCompositeOperation = 'source-in';
          layerContext.fillStyle = tint;
          layerContext.fillRect(0, 0, layer.width, layer.height);
          context.globalAlpha = 0.85;
        }
        context.drawImage(layer, left, topPx);

      }

      if (POSTER) return;

      /* Sin nada sonando, la invitación bien a la vista, debajo del nombre y
         latiendo despacio. */
      if (idle) {
        const touchOnly = window.matchMedia?.('(hover: none)').matches;
        // Una línea más del ASCII, en la grilla y sin caja, apenas latiendo.
        const invite = touchOnly ? '> tocá para reproducir_' : '> [espacio] para reproducir_';
        const line = center(invite, cols);
        const start = line.length - line.trimStart().length;
        const y = Math.max(0, g.fieldEnd - 2) * lineH;
        context.globalAlpha = 1;
        context.fillStyle = BG;
        context.fillRect(x0 + (start - 1) * charW, y, (invite.length + 2) * charW, lineH);
        context.globalAlpha = props.reducedMotion ? 0.6 : 0.45 + 0.2 * Math.sin(now / 600);
        context.fillStyle = INK;
        context.fillText(line, x0, y);
      }

      /* ---------- Título ---------- */
      context.globalAlpha = 1;
      context.fillStyle = INK;
      if (props.sourceName) {
        /* Arriba a la izquierda; termina antes de la otra esquina, donde va el
           botón de salir (lo que ocupan 8 columnas de la grilla). En el
           teléfono, con la letra de los controles: la de la grilla no se leía. */
        if (g.mobile) context.font = `${g.ctlFont}px ${FONT}`;
        const w = g.mobile ? g.ctlCharW : charW;
        const room = Math.max(0, Math.floor((cols * charW - 9 * charW) / w) - 1);
        const label = props.sourceName.length > room ? `${props.sourceName.slice(0, room - 1)}…` : props.sourceName;
        context.globalAlpha = g.mobile ? 0.6 : 0.5;
        // Sin lugar ni para una letra y los puntos suspensivos, no va.
        if (room >= 2) context.fillText(label, x0 + charW, lineH * 0.5);
        context.font = `${g.font}px ${FONT}`;
      }
      if (props.track) {
        /* Justo encima de la portada, pegados a ella. Se limpia el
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
      // Los controles, del color de la portada que suena.
      if (closeRef.current && closeColor !== tint) {
        closeColor = tint;
        closeRef.current.style.color = tint;
      }
      // Con su letra, más grande; el texto va centrado en el alto de su fila.
      context.font = `${g.ctlFont}px ${FONT}`;
      const inRow = g.mobile ? (g.ctlLineH - g.ctlFont * 1.1) / 2 : 0;
      context.globalAlpha = 0.85;
      context.fillStyle = tint;
      const total = props.duration || 30;
      const at = props.track ? position.current : 0;
      // En la computadora, con un espacio de margen a cada lado como siempre.
      const edge = g.mobile ? '' : ' ';
      const status = playing ? '> ' : '|| ';
      const left = `${edge}${status}${formatSeconds(at)} [`;
      const right = `] ${formatSeconds(total)}${edge}`;
      const span = Math.max(4, g.blockCols - left.length - right.length - (g.volWide ? g.volText + (g.mobile ? 3 : 2) : 0));
      const done = Math.round(clamp(at / total) * span);
      const bar = '#'.repeat(done) + '.'.repeat(span - done);
      context.fillText(left + bar + right, g.blockX0, g.progY + inRow);

      const level = props.muted ? 0 : clamp(props.volume ?? 1);
      const filled = Math.round(level * VOL_BAR);
      const volume = `${props.muted ? 'mut' : 'vol'} [${'#'.repeat(filled)}${'.'.repeat(VOL_BAR - filled)}] ${String(Math.round(level * 100)).padStart(3)}%`;
      context.globalAlpha = props.muted ? 0.5 : 0.85;
      context.fillText(volume, g.volX, g.volY + inRow);

      context.globalAlpha = 0.4;
      const touch = window.matchMedia?.('(hover: none)').matches;
      const help = !props.track
        ? (touch ? '' : '[a] o [esc] salir')
        : touch
        ? 'izq. anterior · centro pausa · der. siguiente'
        : '[espacio] pausa · [n] [p] otra · [<-] [->] 5 s · [+] [-] [m] volumen · [b] fondo · [a] o [esc] salir';
      // Recién cambiado el fondo, la ayuda dice cuál es.
      let footer = help;
      if (props.track && now - background.current.at < 2200) {
        context.globalAlpha = 0.75;
        footer = `fondo: ${BACKGROUNDS[background.current.index].label} (${background.current.index + 1}/${BACKGROUNDS.length})`;
      }
      context.fillText(center(footer, g.ctlCols), g.ctlX0, g.helpY + inRow);
      context.font = `${g.font}px ${FONT}`; // de vuelta a la letra de la grilla

      /* ---------- Cursor ----------
         El del mouse se dibuja en la grilla, del color de la portada: unos
         corchetes que encierran la celda de abajo y se separan con el beat.
         Sobre la portada avisan qué hace el clic ahí: [||] pausa, [>] sigue. */
      if (!hand.inside || !hand.mouse) return;
      const col = Math.floor(mx);
      const row = Math.floor(my);
      const overCover =
        hasCover && col >= coverX && col < coverX + coverCols && row >= coverY && row < coverY + coverRows;
      // Un carácter, sobre un recuadro del color de fondo para que se lea.
      const put = (c, r, ch) => {
        if (c < 0 || c >= cols || r < 0 || r >= rows) return;
        context.globalAlpha = 1;
        context.fillStyle = BG;
        context.fillRect(x0 + c * charW, r * lineH, charW, lineH);
        context.fillStyle = tint;
        context.fillText(ch, x0 + c * charW, r * lineH);
      };
      if (overCover) {
        const label = playing ? '[||]' : '[>]';
        for (let k = 0; k < label.length; k += 1) put(col - 1 + k, row, label[k]);
      } else {
        const gap = !props.reducedMotion && pulse > 0.5 ? 2 : 1;
        put(col - gap, row, '[');
        put(col + gap, row, ']');
      }
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return (
    <div className={POSTER ? 'ascii ascii--poster' : 'ascii'} role="dialog" aria-modal="true" aria-label="Visualizador ASCII">
      <canvas
        ref={canvasRef}
        className="ascii__canvas"
        onClick={onTap}
        onPointerDown={onPointerDown}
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
