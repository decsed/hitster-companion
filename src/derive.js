import {
  FORMAT,
  MAX_ARTISTS,
  MAX_ACCOUNT_ID_LENGTH,
  MAX_GENRE_LENGTH,
  MAX_GENRES,
  MAX_ID_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TRACKS,
  PROVENANCE,
  VERSION,
  assertNoForbiddenKeys,
  validateProfile,
} from "./schema.js";

function normalizeText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength).trim();
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function bandFor(index, total) {
  if (total <= 0) return "low";
  const highLimit = Math.ceil(total / 3);
  const mediumLimit = Math.ceil((2 * total) / 3);
  if (index < highLimit) return "high";
  if (index < mediumLimit) return "medium";
  return "low";
}

function rankWeights(entries) {
  const total = entries.length;
  return entries.map((entry, index) => ({
    ...entry,
    weight: total === 0 ? 0 : round2((total - index) / total),
    band: bandFor(index, total),
  }));
}

function deriveArtists(rawArtists) {
  const kept = [];
  const seenIds = new Set();
  const source = Array.isArray(rawArtists) ? rawArtists : [];
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const id = normalizeText(item.id, MAX_ID_LENGTH);
    const name = normalizeText(item.name, MAX_NAME_LENGTH);
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    const genres = Array.isArray(item.genres)
      ? [...new Set(item.genres.map((genre) => normalizeText(genre, MAX_GENRE_LENGTH)).filter(Boolean))]
      : [];
    kept.push({ id, name, genres });
    if (kept.length === MAX_ARTISTS) break;
  }
  const ranked = rankWeights(kept).map((artist) => ({
    id: artist.id,
    name: artist.name,
    weight: artist.weight,
    band: artist.band,
    genres: artist.genres,
  }));
  return ranked;
}

function deriveTracks(rawTracks) {
  const kept = [];
  const seenIds = new Set();
  const source = Array.isArray(rawTracks) ? rawTracks : [];
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const id = normalizeText(item.id, MAX_ID_LENGTH);
    const name = normalizeText(item.name, MAX_NAME_LENGTH);
    if (!id || !name || seenIds.has(id)) continue;
    const artistNames = Array.isArray(item.artists)
      ? item.artists.map((artist) => (artist && typeof artist.name === "string" ? artist.name : ""))
      : [];
    const primaryArtist = normalizeText(artistNames.join(", "), MAX_NAME_LENGTH) || "Unknown artist";
    seenIds.add(id);
    kept.push({ id, name, artist: primaryArtist });
    if (kept.length === MAX_TRACKS) break;
  }
  return rankWeights(kept).map((track) => ({
    id: track.id,
    name: track.name,
    artist: track.artist,
    weight: track.weight,
    band: track.band,
  }));
}

function deriveGenres(artistsWithGenres) {
  const scores = new Map();
  const displayNames = new Map();
  for (const artist of artistsWithGenres) {
    for (const genre of artist.genres) {
      const key = genre.toLowerCase();
      if (!displayNames.has(key)) displayNames.set(key, genre);
      scores.set(key, (scores.get(key) || 0) + artist.weight);
    }
  }
  const sorted = [...scores.entries()]
    .map(([key, score]) => ({ name: displayNames.get(key), score }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, MAX_GENRES);
  if (sorted.length === 0) return [];
  const maxScore = sorted[0].score || 1;
  const total = sorted.length;
  return sorted.map((entry, index) => ({
    name: entry.name,
    weight: round2(entry.score / maxScore),
    band: bandFor(index, total),
  }));
}

export function deriveCompactProfile({
  account,
  topArtists,
  topTracks,
  generatedAt,
  provenance = PROVENANCE,
}) {
  const accountId = normalizeText(account && account.accountId, MAX_ACCOUNT_ID_LENGTH);
  if (!accountId) {
    throw new Error("Spotify profile response did not include an account id.");
  }
  const displayName = normalizeText(account && account.displayName, MAX_NAME_LENGTH) || "Spotify listener";
  const artistsWithGenres = deriveArtists(topArtists);
  const artists = artistsWithGenres.map(({ genres, ...artist }) => artist);
  const tracks = deriveTracks(topTracks);
  const genres = deriveGenres(artistsWithGenres);
  const profile = {
    format: FORMAT,
    version: VERSION,
    generatedAt,
    provenance,
    accountId,
    displayName,
    artists,
    tracks,
    genres,
  };
  assertNoForbiddenKeys(profile);
  validateProfile(profile);
  return profile;
}
