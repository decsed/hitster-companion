import { deriveCompactProfile } from "./derive.js";
import { PROVENANCE } from "./schema.js";

const API_BASE = "https://api.spotify.com/v1";

function spotifyError(message, code, status) {
  const error = new Error(message);
  error.code = code;
  if (typeof status === "number") error.status = status;
  return error;
}

async function fetchJson(url, accessToken, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw spotifyError("Could not reach Spotify. Check your connection and try again.", "network");
  }
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  if (!response.ok) {
    if (response.status === 401) {
      throw spotifyError(
        "Spotify authorization expired or was revoked. Connect Spotify again.",
        "unauthorized",
        401,
      );
    }
    if (response.status === 403) {
      throw spotifyError(
        "This Spotify account is not allowed for this app yet. Ask the app owner to add your account in Spotify User Management, then try again.",
        "forbidden",
        403,
      );
    }
    if (response.status === 429) {
      throw spotifyError(
        "Spotify is rate-limiting requests. Wait a moment and try again.",
        "rate_limited",
        429,
      );
    }
    throw spotifyError(
      (json && json.error && json.error.message) || `Spotify request failed (${response.status}).`,
      "request_failed",
      response.status,
    );
  }
  return json;
}

/**
 * Fetches authorized top items on the player's phone, derives the compact token-free profile,
 * and returns only that compact profile. Tokens and raw Spotify responses are never stored or
 * included in the returned value.
 */
export async function fetchAndDeriveProfile({
  accessToken,
  fetchImpl = fetch,
  now = () => new Date(),
}) {
  if (typeof accessToken !== "string" || !accessToken) {
    throw spotifyError("Spotify authorization is missing. Connect Spotify again.", "missing_token");
  }
  const me = await fetchJson(`${API_BASE}/me`, accessToken, fetchImpl);
  if (!me || typeof me.account_id !== "string" || !me.account_id) {
    throw spotifyError("Spotify did not return an account id for this profile.", "missing_account");
  }
  const topArtists = await fetchJson(
    `${API_BASE}/me/top/artists?time_range=medium_term&limit=50`,
    accessToken,
    fetchImpl,
  );
  const topTracks = await fetchJson(
    `${API_BASE}/me/top/tracks?time_range=medium_term&limit=50`,
    accessToken,
    fetchImpl,
  );
  return deriveCompactProfile({
    account: { accountId: me.account_id, displayName: me.display_name },
    topArtists: topArtists && Array.isArray(topArtists.items) ? topArtists.items : [],
    topTracks: topTracks && Array.isArray(topTracks.items) ? topTracks.items : [],
    generatedAt: now().toISOString(),
    provenance: PROVENANCE,
  });
}
