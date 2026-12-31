export const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
export const TOKEN_URL = "https://accounts.spotify.com/api/token";
export const SCOPE = "user-top-read";

const RANDOM_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
const UNBIASED_LIMIT = 256 - (256 % RANDOM_CHARS.length);

export function generateRandomString(length, cryptoImpl = globalThis.crypto) {
  if (!Number.isInteger(length) || length <= 0) {
    throw new Error("Random string length must be a positive integer.");
  }
  if (!cryptoImpl || typeof cryptoImpl.getRandomValues !== "function") {
    throw new Error("Secure random generation is unavailable in this browser.");
  }
  let output = "";
  while (output.length < length) {
    const chunk = new Uint8Array(Math.max(16, length));
    cryptoImpl.getRandomValues(chunk);
    for (const byte of chunk) {
      if (byte < UNBIASED_LIMIT && output.length < length) {
        output += RANDOM_CHARS[byte % RANDOM_CHARS.length];
      }
    }
  }
  return output;
}

export function base64UrlEncode(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("base64UrlEncode expects a Uint8Array.");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function sha256Base64Url(text, cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl || !cryptoImpl.subtle || typeof cryptoImpl.subtle.digest !== "function") {
    throw new Error("Cryptographic SHA-256 is unavailable. Open this page over HTTPS in a modern browser.");
  }
  const digest = await cryptoImpl.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return base64UrlEncode(new Uint8Array(digest));
}

export async function createPkcePair(cryptoImpl = globalThis.crypto) {
  const verifier = generateRandomString(64, cryptoImpl);
  const state = generateRandomString(16, cryptoImpl);
  const challenge = await sha256Base64Url(verifier, cryptoImpl);
  return { verifier, state, challenge };
}

export function buildAuthorizeUrl({ clientId, redirectUri, state, challenge, scope = SCOPE }) {
  if (!clientId || !redirectUri || !state || !challenge) {
    throw new Error("Missing required Spotify authorization parameters.");
  }
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    state,
    scope,
    code_challenge_method: "S256",
    code_challenge: challenge,
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

export function parseCallbackParams(search) {
  const params = new URLSearchParams(search || "");
  if (params.has("error")) {
    return {
      type: "error",
      error: params.get("error") || "authorization_failed",
      description: params.get("error_description") || "",
    };
  }
  if (params.has("code")) {
    return {
      type: "code",
      code: params.get("code") || "",
      state: params.get("state") || "",
    };
  }
  return { type: "none" };
}

/**
 * Exchanges the authorization code with PKCE (no client secret) and returns only the access token.
 * Any refresh token in the response is deliberately ignored and never retained.
 */
export async function exchangeCode({ clientId, redirectUri, code, verifier, fetchImpl = fetch }) {
  if (!clientId || !redirectUri || !code || !verifier) {
    throw new Error("Missing required token exchange parameters.");
  }
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  if (!response.ok || !json || typeof json.access_token !== "string" || !json.access_token) {
    const error = new Error(
      (json && (json.error_description || json.error)) || `Spotify token request failed (${response.status}).`,
    );
    error.code = "token_exchange_failed";
    error.status = response.status;
    throw error;
  }
  return json.access_token;
}
