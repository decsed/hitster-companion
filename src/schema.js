// Shared strict schema and bounds for the Hitster compact player-profile transfer payload.
// Keep these values in sync with app/src/main/java/com/ecsed/hitster/profile/TransferCodec.kt.

export const FORMAT = "hitster-profile";
export const VERSION = 1;
export const CODE_PREFIX = "HTSR1";
export const PROVENANCE = "spotify:user-top-read:medium_term";

export const MAX_ARTISTS = 10;
export const MAX_TRACKS = 10;
export const MAX_GENRES = 10;
export const MAX_NAME_LENGTH = 60;
export const MAX_ID_LENGTH = 64;
export const MAX_GENRE_LENGTH = 40;
export const MAX_GENERATED_AT_LENGTH = 40;
export const MAX_PROVENANCE_LENGTH = 80;
export const MAX_ACCOUNT_ID_LENGTH = 64;
export const MAX_JSON_BYTES = 8192;
export const MAX_COMPRESSED_BYTES = 2048;
export const MAX_CODE_LENGTH = 4096;

export const ALLOWED_BANDS = new Set(["high", "medium", "low"]);
export const FORBIDDEN_KEY_PARTS = [
  "token",
  "secret",
  "password",
  "authorization",
  "credential",
  "cookie",
  "email",
  "bearer",
  "access",
  "refresh",
];

const TOP_LEVEL_KEYS = new Set([
  "format",
  "version",
  "generatedAt",
  "provenance",
  "accountId",
  "displayName",
  "artists",
  "tracks",
  "genres",
]);
const ARTIST_KEYS = new Set(["id", "name", "weight", "band"]);
const TRACK_KEYS = new Set(["id", "name", "artist", "weight", "band"]);
const GENRE_KEYS = new Set(["name", "weight", "band"]);
const GENERATED_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export class TransferCodeError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = "TransferCodeError";
    this.reason = reason;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function assertNoForbiddenKeys(value) {
  if (Array.isArray(value)) {
    for (const item of value) assertNoForbiddenKeys(item);
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, nested] of Object.entries(value)) {
    const lower = key.toLowerCase();
    if (FORBIDDEN_KEY_PARTS.some((part) => lower.includes(part))) {
      throw new TransferCodeError(
        "TOKEN_OR_CREDENTIAL_REJECTED",
        "Profile payload contains a token or credential field.",
      );
    }
    assertNoForbiddenKeys(nested);
  }
}

function requireExactKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new TransferCodeError("INVALID_SCHEMA", `Unexpected field in ${label}.`);
    }
  }
  for (const key of allowed) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) {
      throw new TransferCodeError("INVALID_SCHEMA", `Missing field in ${label}.`);
    }
  }
}

function requireString(obj, key) {
  if (typeof obj[key] !== "string") {
    throw new TransferCodeError("INVALID_SCHEMA", `Field ${key} must be a string.`);
  }
  return obj[key];
}

function requireNumber(obj, key) {
  const value = obj[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TransferCodeError("INVALID_SCHEMA", `Field ${key} must be a finite number.`);
  }
  return value;
}

function requireText(value, maxLength, label) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw new TransferCodeError("INVALID_SCHEMA", `Invalid ${label}.`);
  }
}

function requireWeightAndBand(entry, label) {
  const weight = requireNumber(entry, "weight");
  if (weight < 0 || weight > 1) {
    throw new TransferCodeError("INVALID_SCHEMA", `Invalid ${label} weight.`);
  }
  const band = requireString(entry, "band");
  if (!ALLOWED_BANDS.has(band)) {
    throw new TransferCodeError("INVALID_SCHEMA", `Invalid ${label} band.`);
  }
}

function requireArray(obj, key) {
  if (!Array.isArray(obj[key])) {
    throw new TransferCodeError("INVALID_SCHEMA", `Field ${key} must be an array.`);
  }
  return obj[key];
}

export function validateProfile(profile) {
  if (!isPlainObject(profile)) {
    throw new TransferCodeError("INVALID_SCHEMA", "Profile must be a JSON object.");
  }
  assertNoForbiddenKeys(profile);
  requireExactKeys(profile, TOP_LEVEL_KEYS, "payload");
  if (requireString(profile, "format") !== FORMAT) {
    throw new TransferCodeError("INVALID_SCHEMA", "Unexpected profile format.");
  }
  const version = requireNumber(profile, "version");
  if (version !== VERSION) {
    throw new TransferCodeError("UNSUPPORTED_VERSION", "Unsupported profile version.");
  }
  const generatedAt = requireString(profile, "generatedAt");
  if (generatedAt.length > MAX_GENERATED_AT_LENGTH || !GENERATED_AT_RE.test(generatedAt)) {
    throw new TransferCodeError("INVALID_SCHEMA", "Invalid generatedAt timestamp.");
  }
  const provenance = requireString(profile, "provenance");
  if (provenance.trim().length === 0 || provenance.length > MAX_PROVENANCE_LENGTH) {
    throw new TransferCodeError("INVALID_SCHEMA", "Invalid profile provenance.");
  }
  requireText(profile.accountId, MAX_ACCOUNT_ID_LENGTH, "Spotify account identity");
  requireText(profile.displayName, MAX_NAME_LENGTH, "display name");

  const artists = requireArray(profile, "artists");
  if (artists.length > MAX_ARTISTS) {
    throw new TransferCodeError("OVERSIZED", "Artist evidence exceeds its cap.");
  }
  const artistIds = new Set();
  for (const artist of artists) {
    if (!isPlainObject(artist)) {
      throw new TransferCodeError("INVALID_SCHEMA", "Artist entries must be objects.");
    }
    requireExactKeys(artist, ARTIST_KEYS, "artist");
    const id = requireString(artist, "id");
    const name = requireString(artist, "name");
    requireText(id, MAX_ID_LENGTH, "artist id");
    requireText(name, MAX_NAME_LENGTH, "artist name");
    requireWeightAndBand(artist, "artist");
    if (artistIds.has(id)) {
      throw new TransferCodeError("INVALID_SCHEMA", "Duplicate artist identity.");
    }
    artistIds.add(id);
  }

  const tracks = requireArray(profile, "tracks");
  if (tracks.length > MAX_TRACKS) {
    throw new TransferCodeError("OVERSIZED", "Track evidence exceeds its cap.");
  }
  const trackIds = new Set();
  for (const track of tracks) {
    if (!isPlainObject(track)) {
      throw new TransferCodeError("INVALID_SCHEMA", "Track entries must be objects.");
    }
    requireExactKeys(track, TRACK_KEYS, "track");
    const id = requireString(track, "id");
    const name = requireString(track, "name");
    const artist = requireString(track, "artist");
    requireText(id, MAX_ID_LENGTH, "track id");
    requireText(name, MAX_NAME_LENGTH, "track name");
    requireText(artist, MAX_NAME_LENGTH, "track artist");
    requireWeightAndBand(track, "track");
    if (trackIds.has(id)) {
      throw new TransferCodeError("INVALID_SCHEMA", "Duplicate track identity.");
    }
    trackIds.add(id);
  }

  const genres = requireArray(profile, "genres");
  if (genres.length > MAX_GENRES) {
    throw new TransferCodeError("OVERSIZED", "Genre evidence exceeds its cap.");
  }
  const genreNames = new Set();
  for (const genre of genres) {
    if (!isPlainObject(genre)) {
      throw new TransferCodeError("INVALID_SCHEMA", "Genre entries must be objects.");
    }
    requireExactKeys(genre, GENRE_KEYS, "genre");
    const name = requireString(genre, "name");
    requireText(name, MAX_GENRE_LENGTH, "genre name");
    requireWeightAndBand(genre, "genre");
    const key = name.toLowerCase();
    if (genreNames.has(key)) {
      throw new TransferCodeError("INVALID_SCHEMA", "Duplicate genre.");
    }
    genreNames.add(key);
  }
}
