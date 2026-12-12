import { memo, useCallback } from 'react';
import useMediaQuery from '../hooks/useMediaQuery.js';
import Cover from './Cover.jsx';
import EqBars from './EqBars.jsx';
import MoreOnSpotify from './MoreOnSpotify.jsx';
import SplitTitle from './SplitTitle.jsx';
import usePlaybackPosition from '../hooks/usePlaybackPosition.js';

/**
 * Indicador de avance de la celda que suena.
 *
 * Vive en su propio componente para que la suscripcion a la posicion no obligue
 * a repintar la celda entera (portada, velo, textos) veinte veces por segundo:
 * lo unico que cambia es una variable CSS.
 */
function CellProgress({ subscribePosition, duration }) {
  const position = usePlaybackPosition(subscribePosition);
  const progress = duration ? Math.min(1, position / duration) : 0;
  return <span className="cell__progress" style={{ '--progress': progress }} />;
}

/**
 * Vista en mosaico: solo portadas, muy juntas, y el texto aparece al pasar
 * el raton.
 *
 * Las imagenes van con draggable={false} y pointer-events desactivados: sin
 * eso, arrastrar para desplazar la pagina o bien seleccionaba las portadas en
 * azul o bien el navegador se las llevaba con su arrastre nativo de imagenes.
 */
/**
 * El trozo de portada que le toca a una casilla del mosaico de un album.
 *
 * Es la portada ENTERA, del tamaño de un bloque de `side` x `side` casillas,
 * desplazada para que por la ventana de la casilla asome solo su parte. Todas
 * piden la misma URL, asi que el navegador la descarga una vez.
 *
 * La fila va en modulo `side`: en un disco con mas canciones de las que caben
 * en un cuadrado, la portada vuelve a empezar entera en el bloque siguiente en
 * vez de estirarse.
 */
function Piece({ src, slot, side }) {
  return (
    <img
      className="cell__piece"
      src={src}
      alt=""
      decoding="async"
      draggable={false}
      style={{ '--col': slot % side, '--row': Math.floor(slot / side) % side }}
    />
  );
}

function GridCell({
  track,
  index,
  mosaic,
  side,
  isFocused,
  isCurrent,
  isPlaying,
  playable,
  pending,
  heard,
  slot,
  subscribePosition,
  duration,
  register,
  onSelect,
  onHover,
  love = 0,
  loved = false,
  onReact,
  onSimilar,
}) {
  const setNode = useCallback((node) => register(index, node), [register, index]);
  const handleClick = useCallback(() => onSelect(index), [onSelect, index]);
  /* Solo con mouse: el toque también dispara un «enter», y marcar la casilla
     en ese momento cambia lo que se ve justo antes del clic (ver el :hover de
     .cell__love en app.css). */
  const handleEnter = useCallback(
    (event) => {
      if (event.pointerType === 'mouse') onHover(index);
    },
    [onHover, index],
  );

  const className = [
    'cell',
    isCurrent ? 'cell--current' : '',
    isFocused ? 'cell--focused' : '',
    playable || pending ? '' : 'cell--dead',
    mosaic ? 'cell--piece' : '',
    heard ? 'cell--heard' : '',
    loved ? 'cell--loved' : '',
    onReact ? '' : 'cell--no-love',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <li ref={setNode} className={className} style={{ '--i': slot }}>
      <button
        type="button"
        className="cell__hit"
        onClick={handleClick}
        onPointerEnter={handleEnter}
        onKeyDown={(event) => {
          if (event.key === ' ' || event.key === 'Enter') event.preventDefault();
        }}
        aria-current={isCurrent ? 'true' : undefined}
        aria-label={
          playable
            ? `Reproducir ${track.title} de ${track.artistLine}`
            : `${track.title} de ${track.artistLine} (sin preview disponible)`
        }
      >
        {mosaic ? (
          <Piece src={mosaic} slot={slot} side={side} />
        ) : (
          <Cover art={track.art} sizes="clamp(88px, 11vw, 150px)" />
        )}

        <span className="cell__veil">
          {/* En un album el artista es el mismo en todas: lo que distingue a
              cada casilla es su numero de pista. */}
          {mosaic && track.trackNumber ? (
            <span className="cell__num">{String(track.trackNumber).padStart(2, '0')}</span>
          ) : null}
          <span className="cell__title">
            <SplitTitle text={track.title} animate={isCurrent} />
          </span>
          {mosaic ? null : <span className="cell__artist">{track.artistLine}</span>}
          {!playable ? <span className="tag--badge">Sin preview</span> : null}
        </span>

        {/* Distintivo de la que suena: barras animadas si esta sonando,
            triangulo de play si esta en pausa. En la cuadricula no hay ficha
            desplegada, asi que este icono es lo unico que lo distingue. */}
        {isCurrent ? (
          <span className={`cell__mark${isPlaying ? ' cell__mark--live' : ''}`}>
            {isPlaying ? (
              <EqBars playing />
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 5.5v13l11-6.5z" />
              </svg>
            )}
          </span>
        ) : null}

        {/* Indicador, no control: una celda de ~100 px no permite apuntar con
            precision suficiente para arrastrar. Se ajusta desde la lista. */}
        {isCurrent ? (
          <CellProgress subscribePosition={subscribePosition} duration={duration} />
        ) : null}
      </button>

      {/* Fuera del boton de la celda: un boton dentro de otro es HTML invalido.
          Solo el corazon; "No la conocía" no cabe en ~100 px y sigue en la
          lista y en la vista grande. */}
      {onReact ? (
        <button
          type="button"
          className="cell__love"
          data-no-drag
          onClick={() => onReact(track.id, 'love')}
          /* Enter y Espacio son del manejador global (reproducir): aqui son
             del corazon. */
          onKeyDown={(event) => {
            if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
          }}
          aria-pressed={loved}
          aria-label={`Me gustó ${track.title}${love ? ` (${love})` : ''}`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
          </svg>
        </button>
      ) : null}

      {/* «Parecidas a esta»: la cuadrícula no tiene ficha, así que abre el
          panel lateral (SimilarDrawer). Va al lado del corazón y aparece igual. */}
      {onSimilar ? (
        <button
          type="button"
          className="cell__similar"
          data-no-drag
          onClick={() => onSimilar(track)}
          onKeyDown={(event) => {
            if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
          }}
          aria-label={`Parecidas a ${track.title}`}
          title="Parecidas a esta"
        >
          ✦
        </button>
      ) : null}
    </li>
  );
}

const Cell = memo(GridCell);

/* Lado del mosaico de un album, en casillas. SIEMPRE cuadrado: las portadas
   lo son, y una reticula de 4 x 3 obligaba a `object-fit: cover` a recortarle
   un trozo. Con topes: por debajo de 3 las casillas serian enormes, y por
   encima de 6 —5 en movil— cada trozo es tan pequeño que ya no se lee ni la
   portada ni el titulo. */
function mosaicSide(total, compact) {
  return Math.min(compact ? 5 : 6, Math.max(3, Math.ceil(Math.sqrt(total))));
}

export default function TrackGrid({
  items,
  mosaic = null,
  focusedIndex,
  playingIndex,
  isPlayable,
  isPending,
  heard,
  isPlaying,
  subscribePosition,
  duration,
  register,
  onSelect,
  onHover,
  onPointerDown,
  reactions,
  onSimilar = null,
  moreCount = 0,
  moreUrl = null,
}) {
  const compact = useMediaQuery('(max-width: 720px)');

  /* Un album no tiene una portada por cancion, tiene UNA. En vez de repetirla
     en cada casilla se reparte: la reticula entera es la portada y cada
     cancion es un trozo. Ordenar o filtrar mueve las canciones, no el dibujo,
     porque el trozo va por posicion y no por pista. */
  const moreSlot = moreUrl && moreCount > 0 ? 1 : 0;
  const total = items.length + moreSlot;
  const side = mosaic ? mosaicSide(total, compact) : 0;

  /* Se completa hasta cerrar el cuadrado —o el ultimo, si el disco da para
     varios— con casillas que solo llevan su trozo, sin cancion. Sin ellas la
     portada quedaria a medias. */
  const block = side * side;
  const fillers = mosaic ? Math.ceil(total / block) * block - total : 0;

  return (
    <ul
      className={`grid${mosaic ? ' grid--mosaic' : ''}`}
      style={mosaic ? { '--side': side } : undefined}
      onPointerDown={onPointerDown}
      onMouseLeave={() => onHover(null)}
    >
      {items.map(({ track, index }, slot) => {
        const isCurrent = index === playingIndex;
        return (
          <Cell
            key={`${track.id}-${index}`}
            track={track}
            index={index}
            slot={slot}
            mosaic={mosaic}
            side={side}
            isFocused={index === focusedIndex}
            isCurrent={isCurrent}
            playable={isPlayable(index)}
            pending={isPending(index)}
            heard={heard?.has(track.id) ?? false}
            isPlaying={isPlaying}
            subscribePosition={subscribePosition}
            duration={isCurrent ? duration : 0}
            register={register}
            onSelect={onSelect}
            onHover={onHover}
            /* Primitivos y no el objeto: una reaccion solo repinta su celda. */
            love={reactions?.counts[track.id]?.love || 0}
            loved={reactions?.mine.has(`${track.id}:love`) ?? false}
            onReact={reactions ? reactions.toggle : null}
            onSimilar={onSimilar}
          />
        );
      })}

      {/* Cierra la reticula como una casilla mas. `slot` sigue la cuenta de las
          demas para que herede el escalonado de entrada en vez de aparecer de
          golpe cuando las otras aun estan entrando. */}
      <MoreOnSpotify
        variant="grid"
        count={moreCount}
        url={moreUrl}
        slot={items.length}
        onHover={onHover}
      />

      {Array.from({ length: fillers }, (_, n) => {
        const slot = total + n;
        return (
          <li key={`fill-${slot}`} className="cell cell--piece cell--fill" aria-hidden="true" style={{ '--i': slot }}>
            <Piece src={mosaic} slot={slot} side={side} />
          </li>
        );
      })}
    </ul>
  );
}
