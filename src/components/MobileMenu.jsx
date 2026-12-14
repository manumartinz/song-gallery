import { useEffect, useRef, useState } from 'react';
import Recommend from './RecommendForm.jsx';
import VolumeControl from './VolumeControl.jsx';
import { ShelfGlyph } from './ViewToggle.jsx';
import useMediaQuery from '../hooks/useMediaQuery.js';

/**
 * Menú hamburguesa del teléfono.
 *
 * En la barra de un móvil no entraban la firma, el selector de playlist, la
 * nota de recomendar, el volumen y el conmutador de vista: todo quedaba en
 * miniatura y la nota sola no decía qué hacía. Ahora la barra lleva solo la
 * firma, el selector y este botón, y lo demás va en una hoja que sube desde
 * abajo, igual que la de las playlists:
 *
 *  - «Recomendame una canción», grande y con su texto entero.
 *  - La vista, lista o cuadrícula, con el nombre de cada una.
 *  - El volumen, con una barra a lo ancho que se puede agarrar con el dedo.
 *
 * En ancho no pinta nada: ahí esos controles siguen en la barra.
 */
export default function MobileMenu({ view, onView, volume, muted, onVolume, onToggleMute, controls }) {
  const compact = useMediaQuery('(max-width: 720px)');
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!compact) setOpen(false);
  }, [compact]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!compact) return null;

  const percent = Math.round((muted ? 0 : volume) * 100);
  const chooseView = (next) => {
    onView(next);
    setOpen(false); // para ver el cambio enseguida
  };

  return (
    <div className="burger" ref={rootRef}>
      <button
        type="button"
        className={`burger__btn${open ? ' burger__btn--on' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={open ? 'Cerrar el menú' : 'Abrir el menú'}
      >
        <span className="burger__lines" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </button>

      {open ? <div className="menu__scrim" onClick={() => setOpen(false)} aria-hidden="true" /> : null}

      {open ? (
        <div className="menu__panel burger__panel" role="dialog" aria-label="Menú">
          <span className="menu__grip" aria-hidden="true" />

          {/* El formulario no vive en la hoja (ver RecommendProvider): al
              abrirlo, la hoja se cierra y no queda detrás. */}
          <Recommend className="burger__rec" onOpen={() => setOpen(false)}>
            Recomendame una canción
          </Recommend>

          {controls ? (
            <>
              <p className="menu__section">Vista</p>
              <div className="burger__views" role="group" aria-label="Formato de vista">
                <button
                  type="button"
                  className={`burger__view${view === 'list' ? ' burger__view--on' : ''}`}
                  onClick={() => chooseView('list')}
                  aria-pressed={view === 'list'}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="1" y="2.5" width="14" height="1.6" rx="0.8" />
                    <rect x="1" y="7.2" width="14" height="1.6" rx="0.8" />
                    <rect x="1" y="11.9" width="14" height="1.6" rx="0.8" />
                  </svg>
                  <span>Lista</span>
                </button>
                <button
                  type="button"
                  className={`burger__view${view === 'grid' ? ' burger__view--on' : ''}`}
                  onClick={() => chooseView('grid')}
                  aria-pressed={view === 'grid'}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="1" y="1" width="6" height="6" rx="1" />
                    <rect x="9" y="1" width="6" height="6" rx="1" />
                    <rect x="1" y="9" width="6" height="6" rx="1" />
                    <rect x="9" y="9" width="6" height="6" rx="1" />
                  </svg>
                  <span>Cuadrícula</span>
                </button>
                <button
                  type="button"
                  className={`burger__view${view === 'shelf' ? ' burger__view--on' : ''}`}
                  onClick={() => chooseView('shelf')}
                  aria-pressed={view === 'shelf'}
                >
                  <ShelfGlyph />
                  <span>Estante</span>
                </button>
              </div>

              <p className="menu__section">Volumen</p>
              <div className="burger__vol">
                <VolumeControl volume={volume} muted={muted} onVolume={onVolume} onToggleMute={onToggleMute} />
                <span className="burger__pct" aria-hidden="true">
                  {muted ? 'mudo' : `${percent}%`}
                </span>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
