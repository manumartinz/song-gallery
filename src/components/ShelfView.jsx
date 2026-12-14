import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { readBeatEnergy } from '../lib/analyser.js';
import EqBars from './EqBars.jsx';

/**
 * Vista «Estante»: las portadas en fila, con perspectiva. La del centro es la
 * grande, y al soltarla ahí suena; las demás quedan en penumbra a los lados.
 *
 * Es la única vista con three.js, y por eso este archivo se carga con
 * React.lazy desde App: quien no la elige no baja la librería.
 *
 * El estado del movimiento (desplazamiento, inercia, destino) vive en refs y lo
 * lee el bucle de dibujo, no React: son sesenta cambios por segundo. React solo
 * se entera de qué casilla quedó al centro, para el pie con título y artista.
 *
 * Solo se dibujan unas pocas portadas alrededor del centro, con un juego fijo
 * de mallas que se reasignan: una playlist de doscientas no crea doscientas.
 */

const SIDE = 8; // portadas visibles a cada lado
const SIZE = 2; // lado de una portada, en unidades de la escena
const FOV = 34;
const PLACEHOLDER = new THREE.Color('#16161b');

/** Dónde va la portada que está a `d` casillas del centro (puede ser fracción). */
function pose(d) {
  const ad = Math.abs(d);
  const sign = Math.sign(d);
  const near = Math.min(1, ad);
  return {
    x: ad < 1 ? d * 1.55 : sign * (1.55 + (ad - 1) * 0.58),
    z: -near * 1.5,
    rotY: -sign * near * 1.08,
  };
}

const coverUrl = (track) => track?.art?.md || track?.art?.lg || track?.art?.sm || null;

export default function ShelfView({
  items,
  playingIndex,
  isPlaying,
  isPlayable,
  isPending,
  register,
  onSelect,
  onView,
  reducedMotion,
}) {
  const stageRef = useRef(null);
  const captionRef = useRef(null);
  const [failed, setFailed] = useState(false);

  const slotOf = useCallback(
    (index) => items.findIndex((item) => item.index === index),
    [items],
  );

  const startSlot = Math.max(0, slotOf(playingIndex));
  const [center, setCenter] = useState(startSlot);

  /* Lo que el bucle necesita leer en cada cuadro sin volver a montarse. */
  const live = useRef(null);
  if (!live.current) {
    live.current = { offset: startSlot, target: startSlot, velocity: 0, dragging: false, chosen: false };
  }
  const props = useRef({});
  props.current = { items, playingIndex, isPlaying, isPlayable, isPending, onSelect, reducedMotion };

  const clampSlot = useCallback((slot) => Math.max(0, Math.min(items.length - 1, slot)), [items.length]);

  /* La que suena manda: si cambia por teclado, al terminar el preview o con el
     aleatorio, el estante va hasta ella. También al filtrar u ordenar, porque
     cambia la casilla en la que está. */
  useEffect(() => {
    const slot = slotOf(playingIndex);
    if (slot === -1) return;
    live.current.target = slot;
    live.current.chosen = false;
  }, [playingIndex, slotOf]);

  useEffect(() => {
    live.current.offset = clampSlot(live.current.offset);
    if (live.current.target != null) live.current.target = clampSlot(live.current.target);
  }, [clampSlot]);

  /* El pie es «la fila» de la que suena: con eso el mini-reproductor sabe que
     está a la vista y se esconde, y los atajos que centran una canción traen
     el estante a la pantalla. */
  useLayoutEffect(() => {
    if (playingIndex === -1 || slotOf(playingIndex) === -1) return undefined;
    register(playingIndex, captionRef.current);
    return () => register(playingIndex, null);
  }, [playingIndex, register, slotOf]);

  /* Elegir una casilla: llevarla al centro y que suene. */
  const choose = useCallback(
    (slot) => {
      const s = clampSlot(slot);
      live.current.target = s;
      live.current.chosen = true;
    },
    [clampSlot],
  );

  useEffect(() => {
    const stage = stageRef.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return undefined;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    stage.prepend(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
    const geometry = new THREE.PlaneGeometry(SIZE, SIZE);

    /* Cada portada lleva su reflejo debajo, como sobre un piso brillante. */
    const pool = [];
    for (let k = 0; k <= SIDE * 2; k += 1) {
      const front = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      const mirror = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false }),
      );
      mirror.scale.y = -1;
      mirror.position.y = -SIZE - 0.04;
      front.add(mirror);
      front.userData.slot = -1;
      scene.add(front);
      pool.push(front);
    }

    const textures = new Map();
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    const textureFor = (url) => {
      if (!url) return null;
      let entry = textures.get(url);
      if (!entry) {
        entry = { texture: null };
        textures.set(url, entry);
        loader.load(url, (texture) => {
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = 4;
          entry.texture = texture;
        });
      }
      return entry.texture;
    };

    const resize = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      /* Que la portada del centro ocupe más o menos la mitad del ancho en un
         teléfono y no se salga por arriba en una pantalla apaisada. */
      const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
      const byHeight = SIZE / (0.62 * 2 * tan);
      const byWidth = SIZE / (0.5 * 2 * tan * camera.aspect);
      camera.position.set(0, 0.35, Math.max(byHeight, byWidth));
      camera.lookAt(0, -0.05, 0);
      camera.updateProjectionMatrix();
    };
    const resizer = new ResizeObserver(resize);
    resizer.observe(stage);
    resize();

    /* ---- Arrastre, clic y rueda ---- */
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let start = null;
    let lastX = 0;
    let lastT = 0;

    const unitPx = () => Math.max(60, stage.clientWidth / 7);

    const onDown = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      start = { x: event.clientX, y: event.clientY, moved: 0, locked: null };
      lastX = event.clientX;
      lastT = performance.now();
    };
    const onMove = (event) => {
      if (!start) return;
      const dx = event.clientX - lastX;
      const totalX = event.clientX - start.x;
      const totalY = event.clientY - start.y;
      /* Un arrastre vertical es scroll de la página: no se lo roba el estante. */
      if (!start.locked && Math.hypot(totalX, totalY) > 6) {
        start.locked = Math.abs(totalX) > Math.abs(totalY) ? 'x' : 'y';
        if (start.locked === 'x') {
          stage.setPointerCapture(event.pointerId);
          live.current.dragging = true;
          live.current.target = null;
        }
      }
      if (start.locked !== 'x') return;
      const now = performance.now();
      const step = -dx / unitPx();
      live.current.offset = clampSlot(live.current.offset + step);
      live.current.velocity = step / Math.max(1, now - lastT);
      lastX = event.clientX;
      lastT = now;
      start.moved += Math.abs(dx);
    };
    const onUp = (event) => {
      if (!start) return;
      const { locked } = start;
      start = null;
      live.current.dragging = false;
      if (locked === 'x') {
        const fling = props.current.reducedMotion ? 0 : live.current.velocity * 220;
        choose(Math.round(live.current.offset + fling));
        return;
      }
      if (locked === 'y') return;
      const rect = stage.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(pool.filter((mesh) => mesh.visible), false)[0];
      if (hit) {
        const { slot } = hit.object.userData;
        const item = props.current.items[slot];
        if (!item) return;
        if (slot === Math.round(live.current.offset)) props.current.onSelect(item.index);
        else choose(slot);
      }
    };
    /* El navegador se queda el gesto (scroll vertical en el teléfono): si no
       se estaba arrastrando el estante, no se elige nada. */
    const onCancel = () => {
      const dragged = start?.locked === 'x';
      start = null;
      live.current.dragging = false;
      if (dragged) choose(Math.round(live.current.offset));
    };
    /* Solo la rueda horizontal (trackpad): la vertical sigue bajando la página. */
    let wheelTimer = 0;
    const onWheel = (event) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      live.current.target = null;
      live.current.offset = clampSlot(live.current.offset + event.deltaX / unitPx());
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => choose(Math.round(live.current.offset)), 140);
    };

    stage.addEventListener('pointerdown', onDown);
    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerup', onUp);
    stage.addEventListener('pointercancel', onCancel);
    stage.addEventListener('wheel', onWheel, { passive: false });

    /* ---- Pulso con el bombo ---- */
    let beatAvg = 0;
    let pulse = 0;
    const beat = () => {
      const { isPlaying: playing, reducedMotion: still } = props.current;
      const energy = playing && !still ? readBeatEnergy() : null;
      if (energy === null) {
        pulse *= 0.9;
        return pulse;
      }
      beatAvg = beatAvg * 0.96 + energy * 0.04;
      const kick = beatAvg > 0 ? Math.max(0, energy / beatAvg - 1.15) : 0;
      pulse = Math.max(pulse * 0.88, Math.min(1, kick));
      return pulse;
    };

    /* ---- Bucle ---- */
    let shown = -1;
    let visibleOnScreen = true;
    let last = performance.now();
    const frame = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const state = live.current;
      const { items: list, playingIndex: playing, isPlayable: playable, isPending: pending } = props.current;

      if (!state.dragging && state.target != null) {
        if (props.current.reducedMotion) state.offset = state.target;
        else state.offset += (state.target - state.offset) * Math.min(1, dt * 8);
        if (Math.abs(state.target - state.offset) < 0.002) {
          state.offset = state.target;
          if (state.chosen) {
            state.chosen = false;
            const item = list[state.target];
            if (item && item.index !== playing) props.current.onSelect(item.index);
          }
        }
      }

      const middle = Math.round(state.offset);
      if (middle !== shown) {
        shown = middle;
        setCenter(middle);
      }

      if (!visibleOnScreen) return;

      const throb = beat();
      pool.forEach((mesh, k) => {
        const slot = middle - SIDE + k;
        const item = list[slot];
        mesh.userData.slot = slot;
        if (!item) {
          mesh.visible = false;
          return;
        }
        mesh.visible = true;
        const d = slot - state.offset;
        const { x, z, rotY } = pose(d);
        mesh.position.set(x, 0, z);
        mesh.rotation.y = rotY;

        const texture = textureFor(coverUrl(item.track));
        const material = mesh.material;
        const mirror = mesh.children[0].material;
        if (material.map !== texture) {
          material.map = texture;
          mirror.map = texture;
          material.needsUpdate = true;
          mirror.needsUpdate = true;
        }
        const ad = Math.abs(d);
        const dead = !playable(item.index) && !pending(item.index);
        const light = (ad < 0.5 ? 1 : Math.max(0.2, 0.55 - (ad - 1) * 0.06)) * (dead ? 0.45 : 1);
        if (texture) material.color.setScalar(light);
        else material.color.copy(PLACEHOLDER);
        mirror.color.copy(material.color);
        mirror.opacity = 0.13 * light * Math.max(0, 1 - ad / (SIDE + 1));

        const scale = item.index === playing && ad < 0.5 ? 1 + throb * 0.035 : 1;
        mesh.scale.set(scale, scale, 1);
        /* Las más lejanas detrás: con transparencias el orden importa. */
        mesh.renderOrder = -Math.round(ad * 10);
      });

      renderer.render(scene, camera);
    };
    renderer.setAnimationLoop(frame);

    /* Fuera de pantalla no se dibuja (el bucle sigue para el estado). */
    const watcher = new IntersectionObserver(([entry]) => {
      visibleOnScreen = entry.isIntersecting;
    });
    watcher.observe(stage);

    return () => {
      renderer.setAnimationLoop(null);
      resizer.disconnect();
      watcher.disconnect();
      clearTimeout(wheelTimer);
      stage.removeEventListener('pointerdown', onDown);
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerup', onUp);
      stage.removeEventListener('pointercancel', onCancel);
      stage.removeEventListener('wheel', onWheel);
      pool.forEach((mesh) => {
        mesh.material.dispose();
        mesh.children[0].material.dispose();
      });
      geometry.dispose();
      textures.forEach((entry) => entry.texture?.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
    // Se monta una vez: lo que cambia lo leen las refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const item = items[Math.min(center, items.length - 1)];
  const track = item?.track;
  const current = item && item.index === playingIndex;
  const playable = item ? isPlayable(item.index) || isPending(item.index) : false;

  if (failed) {
    return (
      <div className="shelf shelf--failed">
        <p>Este navegador no puede mostrar el estante en 3D.</p>
        <button type="button" className="shelf__fallback" onClick={() => onView('grid')}>
          Ver la cuadrícula
        </button>
      </div>
    );
  }

  return (
    <section className="shelf" aria-label="Estante de portadas">
      <div
        ref={stageRef}
        className="shelf__stage"
        tabIndex={0}
        role="listbox"
        aria-label="Portadas. Flechas para moverte, Enter para escuchar."
        aria-activedescendant={track ? 'shelf-current' : undefined}
        onKeyDown={(event) => {
          /* Las flechas de la página son de otros atajos; aquí, con el foco en
             el estante, mueven el estante. Enter lo maneja el teclado global. */
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            event.stopPropagation();
            choose(Math.round(live.current.offset) + (event.key === 'ArrowRight' ? 1 : -1));
          }
        }}
      />

      <div className="shelf__caption" ref={captionRef}>
        <button
          type="button"
          className="shelf__nav"
          onClick={() => choose(center - 1)}
          disabled={center <= 0}
          aria-label="Anterior"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>

        {track ? (
          <button
            type="button"
            id="shelf-current"
            className={`shelf__now${current ? ' shelf__now--current' : ''}`}
            onClick={() => onSelect(item.index)}
            aria-label={
              playable
                ? `${current && isPlaying ? 'Pausar' : 'Reproducir'} ${track.title} de ${track.artistLine}`
                : `${track.title} de ${track.artistLine} (sin preview disponible)`
            }
          >
            <span className="shelf__title">
              {current ? <EqBars playing={isPlaying} /> : null}
              {track.title}
            </span>
            <span className="shelf__artist">{track.artistLine}</span>
            {!playable ? <span className="tag--badge">Sin preview</span> : null}
          </button>
        ) : null}

        <button
          type="button"
          className="shelf__nav"
          onClick={() => choose(center + 1)}
          disabled={center >= items.length - 1}
          aria-label="Siguiente"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>
      <p className="shelf__count" aria-hidden="true">
        {Math.min(center + 1, items.length)} / {items.length}
      </p>
    </section>
  );
}
