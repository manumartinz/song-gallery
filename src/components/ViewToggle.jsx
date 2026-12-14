/** Una portada de frente y dos de canto: el estante. */
export function ShelfGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M0.5 4l3 1v6l-3 1z" />
      <rect x="4.5" y="2.5" width="7" height="11" rx="1" />
      <path d="M15.5 4l-3 1v6l3 1z" />
    </svg>
  );
}

/** Conmutador lista / cuadricula / estante. */
export default function ViewToggle({ view, onChange }) {
  return (
    <div className="views" role="group" aria-label="Formato de vista">
      <button
        type="button"
        className={`views__btn${view === 'list' ? ' views__btn--on' : ''}`}
        onClick={() => onChange('list')}
        aria-pressed={view === 'list'}
        aria-label="Vista en lista"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1" y="2.5" width="14" height="1.6" rx="0.8" />
          <rect x="1" y="7.2" width="14" height="1.6" rx="0.8" />
          <rect x="1" y="11.9" width="14" height="1.6" rx="0.8" />
        </svg>
      </button>

      <button
        type="button"
        className={`views__btn${view === 'grid' ? ' views__btn--on' : ''}`}
        onClick={() => onChange('grid')}
        aria-pressed={view === 'grid'}
        aria-label="Vista en cuadrícula"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1" y="1" width="6" height="6" rx="1" />
          <rect x="9" y="1" width="6" height="6" rx="1" />
          <rect x="1" y="9" width="6" height="6" rx="1" />
          <rect x="9" y="9" width="6" height="6" rx="1" />
        </svg>
      </button>

      <button
        type="button"
        className={`views__btn${view === 'shelf' ? ' views__btn--on' : ''}`}
        onClick={() => onChange('shelf')}
        aria-pressed={view === 'shelf'}
        aria-label="Vista en estante"
      >
        <ShelfGlyph />
      </button>
    </div>
  );
}
