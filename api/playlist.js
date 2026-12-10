/**
 * GET /api/playlist?ref=<url | spotify:playlist:ID | ID>
 *
 * Devuelve la playlist normalizada: metadata de Spotify enriquecida con los
 * generos del artista.
 *
 * NO resuelve las URLs de preview; de eso se encarga /api/previews por tramos.
 * Hacerlo aqui obligaba al primer visitante a esperar hasta 200 resoluciones
 * antes de ver una sola fila.
 */
import { parsePlaylistId, spotifyGet, SpotifyError } from './_spotify.js';
import { pickArt, fetchArtistDetails, normalizeTrack } from './_normalize.js';
import { rateLimited } from './_ratelimit.js';
import { logError } from './_log.js';

const MAX_TRACKS = 200; // tope para que la funcion no se eternice en playlists enormes

const PLAYLIST_FIELDS =
  'id,name,description,images,external_urls(spotify),owner(display_name),tracks(total)';

const TRACK_FIELDS =
  'next,items(added_at,track(id,name,duration_ms,explicit,popularity,track_number,type,is_local,' +
  'external_ids(isrc),external_urls(spotify),' +
  'album(name,release_date,total_tracks,images,external_urls(spotify)),' +
  'artists(id,name,external_urls(spotify))))';

/** Las entradas crudas de una playlist, hasta MAX_TRACKS. La usa también /api/mood. */
export async function fetchAllItems(playlistId) {
  const items = [];
  let url = `/playlists/${playlistId}/tracks?limit=100&fields=${encodeURIComponent(TRACK_FIELDS)}`;

  while (url && items.length < MAX_TRACKS) {
    const page = await spotifyGet(url);
    items.push(...(page.items || []));
    url = page.next;
  }

  return items.slice(0, MAX_TRACKS);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método no permitido.' });
  }

  // La web es publica: sin esto cualquiera puede vaciar la cuota de Spotify.
  if (rateLimited(req, res)) return;

  const playlistId = parsePlaylistId(req.query?.ref);
  if (!playlistId) {
    return res.status(400).json({
      error:
        'Link de playlist no válido. Pega una URL tipo https://open.spotify.com/playlist/... o el id de 22 caracteres.',
    });
  }

  try {
    const [playlist, items] = await Promise.all([
      spotifyGet(`/playlists/${playlistId}?fields=${encodeURIComponent(PLAYLIST_FIELDS)}`),
      fetchAllItems(playlistId),
    ]);

    /* Fuera episodios de podcast, temas locales y huecos de temas retirados.
       Cada pista se queda con su posicion en Spotify (`at`): /api/previews pide
       por offsets de Spotify, y sin ella el cliente pedia por la posicion ya
       filtrada y las ultimas de la lista nunca recibian su preview. */
    const entries = items
      .map((item, at) => ({ ...item, at }))
      .filter(
        (item) => item.track && item.track.id && item.track.type === 'track' && !item.track.is_local,
      );

    const artistDetails = await fetchArtistDetails(entries.map((e) => e.track.artists?.[0]?.id));

    const tracks = entries.map((entry) => ({
      ...normalizeTrack(
        entry.track,
        artistDetails.get(entry.track.artists?.[0]?.id),
        entry.added_at || null,
      ),
      at: entry.at,
    }));

    /* Cache en el edge de Vercel: las visitas repetidas ni tocan Spotify. Corta
       a propósito: con una hora (y un día en stale) las canciones añadidas en
       Spotify tardaban en salir. */
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');

    return res.status(200).json({
      /* Lo dice el servidor y no lo infiere el cliente: es el mismo campo con el
         que /api/album se distingue de esto, y quien pinta la cabecera no tiene
         por que deducirlo de la forma del payload. */
      kind: 'playlist',
      id: playlist.id,
      name: playlist.name,
      description: (playlist.description || '').replace(/<[^>]*>/g, ''),
      owner: playlist.owner?.display_name || null,
      image: pickArt(playlist.images).lg,
      externalUrl: playlist.external_urls?.spotify || null,
      trackCount: tracks.length,
      totalCount: playlist.tracks?.total ?? tracks.length,
      tracks,
    });
  } catch (error) {
    const status = error instanceof SpotifyError ? error.status : 500;
    logError('playlist', { status, message: error.message }, { ref: req.query?.ref });
    return res.status(status).json({ error: error.message || 'Error inesperado.' });
  }
}
