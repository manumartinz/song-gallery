import { useEffect, useRef, useState } from 'react';

/**
 * El botón de /ascii, abajo a la derecha. Con algo sonando no es un ícono: es
 * un adelanto en vivo, la portada de la que suena hecha de caracteres y
 * moviéndose en ondas. Dice qué hay del otro lado mejor que cualquier texto.
 *
 * Sin nada sonando, o si la portada no deja leer sus píxeles (sin CORS),
 * vuelve a ser el ✦ de siempre. Con «reducir movimiento», la portada queda
 * quieta.
 */
const RAMP = " .:-=+*#%@";
const COLS = 13;
const ROWS = 9;
const SIDE_REM = 4; // lo que mide el botón con portada (.ascii-fab--live)
const FPS = 10;

export default function AsciiFab({ track, playing, lifted, reducedMotion, onOpen }) {
  const canvasRef = useRef(null);
  const [live, setLive] = useState(false);
  const shownUrl = useRef(null);
  const url = track?.art?.sm || track?.art?.md || null;

  useEffect(() => {
    // Solo con otra portada: pausar o seguir no debe hacer parpadear el ✦.
    if (shownUrl.current !== url) setLive(false);
    shownUrl.current = url;
    if (!url) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    let raf = 0;
    let last = 0;
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = 'anonymous';

    image.onload = () => {
      if (cancelled) return;
      // La luz de cada celda, una vez por portada.
      const small = document.createElement('canvas');
      small.width = COLS;
      small.height = ROWS;
      const sc = small.getContext('2d', { willReadFrequently: true });
      sc.drawImage(image, 0, 0, COLS, ROWS);
      let data;
      try {
        data = sc.getImageData(0, 0, COLS, ROWS).data;
      } catch {
        return; // sin CORS: queda el ✦
      }
      const luma = new Float32Array(COLS * ROWS);
      for (let i = 0; i < luma.length; i += 1) {
        luma[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
      }

      const ratio = Math.min(2, window.devicePixelRatio || 1);
      // El tamaño del botón con portada, aunque ahora mida menos.
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const side = Math.round(rem * SIDE_REM * ratio);
      canvas.width = side;
      canvas.height = side;
      const context = canvas.getContext('2d');
      const charW = side / COLS;
      const lineH = side / ROWS;
      context.font = `600 ${Math.round(lineH * 1.05)}px ui-monospace, Menlo, Consolas, monospace`;
      context.textBaseline = 'top';
      context.textAlign = 'center';

      const draw = (now) => {
        const t = now / 1000;
        context.globalCompositeOperation = 'source-over';
        context.clearRect(0, 0, side, side);
        context.fillStyle = '#fff';
        for (let y = 0; y < ROWS; y += 1) {
          for (let x = 0; x < COLS; x += 1) {
            const dx = x - COLS / 2 + 0.5;
            const dy = (y - ROWS / 2 + 0.5) * 1.4;
            const d = Math.sqrt(dx * dx + dy * dy);
            const wave = playing && !reducedMotion ? Math.sin(d * 1.1 - t * 3.2) * 0.22 : 0;
            const v = Math.min(1, Math.max(0, luma[y * COLS + x] * 0.9 + 0.08 + wave));
            context.fillText(RAMP[Math.floor(v * (RAMP.length - 1))], (x + 0.5) * charW, y * lineH);
          }
        }
        // El color, de la propia portada: solo queda donde hay letra.
        context.globalCompositeOperation = 'source-in';
        context.drawImage(image, 0, 0, side, side);
      };

      const loop = (now) => {
        raf = requestAnimationFrame(loop);
        if (now - last < 1000 / FPS) return;
        last = now;
        draw(now);
      };
      setLive(true);
      if (playing && !reducedMotion) raf = requestAnimationFrame(loop);
      else draw(performance.now());
    };
    image.src = url;

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [url, playing, reducedMotion]);

  return (
    <button
      type="button"
      className={`ascii-fab${live ? ' ascii-fab--live' : ''}${lifted ? ' ascii-fab--lifted' : ''}`}
      onClick={onOpen}
      aria-label="Ver la que suena en ASCII"
      title="La que suena, en ASCII (a)"
      data-no-drag
    >
      <canvas ref={canvasRef} className="ascii-fab__live" aria-hidden="true" />
      {live ? null : <span aria-hidden="true">✦</span>}
    </button>
  );
}
