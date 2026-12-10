/**
 * GET /api/now
 *
 * Lo que estoy escuchando en Spotify ahora mismo, o lo último que escuché.
 *
 * Habla con MI cuenta y no con el catálogo (como /api/mine): usa un
 * refresh token mío (SPOTIFY_REFRESH_TOKEN) con los permisos
 * user-read-currently-playing y user-read-recently-played. Se saca una vez con
 * `npm run spotify-token`. Sin él, responde 204 y la web no enseña nada.
 *
 * Nunca devuelve más que título, artista, portada, enlace y si suena: ni el
 * dispositivo, ni el contexto, ni nada que diga dónde estoy.
 */
import { pickArt } from './_normalize.js';
import { logError } from './_log.js';
import { userConfigured, userFetch } from './_user.js';

const API = 'https://api.spotify.com/v1/me/player';

/** Lo único que sale de aquí. Los episodios de podcast no cuentan. */
export function toNow(track, playing) {
  if (!track?.id || track.type !== 'track') return null;
  return {
    playing,
    id: track.id,
    title: track.name,
    artist: (track.artists || []).map((a) => a.name).join(', '),
    art: pickArt(track.album?.images).sm,
    url: track.external_urls?.spotify || null,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido.' });

  if (!userConfigured()) {
    res.statusCode = 204;
    return res.end();
  }

  try {
    /* Por userFetch y no con fetch a mano: si Spotify invalida el token antes
       de tiempo, userFetch lo tira y pide otro en el primer 401. A mano se
       seguía usando el viejo hasta su caducidad y esto callaba una hora. */
    const current = await userFetch(`${API}/currently-playing`);
    let now = current ? toNow(current.item, Boolean(current.is_playing)) : null;

    // En pausa o sin nada: lo último que sonó.
    if (!now || !now.playing) {
      try {
        const recent = await userFetch(`${API}/recently-played?limit=1`);
        now = now || toNow(recent?.items?.[0]?.track, false);
      } catch {
        // Sin historial se queda lo que estaba en pausa, si había algo.
      }
    }

    /* Treinta segundos en el edge: suficiente para que una visita con mucho
       tráfico no me gaste la cuota, y lo bastante fresco para "ahora". */
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
    if (!now) {
      res.statusCode = 204;
      return res.end();
    }
    return res.status(200).json(now);
  } catch (error) {
    logError('now', error);
    res.statusCode = 204; // que no se vea: es un adorno, no algo que pueda fallar
    return res.end();
  }
}
