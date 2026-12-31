import {
  buildAuthorizeUrl,
  createPkcePair,
  exchangeCode,
  parseCallbackParams,
} from "./src/pkce.js";
import { fetchAndDeriveProfile } from "./src/profileFlow.js";
import { encodeProfile } from "./src/codec.js";

const VERIFIER_KEY = "hitster.pkce.verifier";
const STATE_KEY = "hitster.pkce.state";

const config = window.HITSTER_COMPANION_CONFIG || {};
let currentTransferCode = "";

function byId(id) {
  return document.getElementById(id);
}

function setHidden(id, hidden) {
  const element = byId(id);
  if (element) element.hidden = hidden;
}

function isConfigured() {
  if (typeof config.clientId !== "string" || !config.clientId.trim()) return false;
  if (typeof config.redirectUri !== "string") return false;
  try {
    const url = new URL(config.redirectUri);
    return url.protocol === "https:" && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function showConnectSection() {
  setHidden("connectSection", false);
  setHidden("statusMessage", true);
  setHidden("errorBox", true);
}

function showLoading(message) {
  byId("statusText").textContent = message;
  setHidden("statusMessage", false);
  setHidden("connectSection", true);
  setHidden("resultSection", true);
  setHidden("errorBox", true);
}

function showError(message) {
  byId("errorText").textContent = message;
  setHidden("errorBox", false);
  setHidden("statusMessage", true);
  setHidden("connectSection", false);
  setHidden("resultSection", true);
}

function clearResult() {
  currentTransferCode = "";
  byId("transferCode").value = "";
  byId("profileSummary").replaceChildren();
  byId("qrContainer").replaceChildren();
  setHidden("qrError", true);
  byId("copyStatus").textContent = "";
  setHidden("resultSection", true);
}

function describeError(error) {
  if (error && error.code === "token_exchange_failed") {
    return "Spotify sign-in could not be completed. Connect Spotify again and approve access.";
  }
  if (error && typeof error.message === "string" && error.message.trim()) {
    if (error.name === "TypeError" || /failed to fetch|networkerror|load failed/i.test(error.message)) {
      return "Could not reach Spotify. Check your connection and try again.";
    }
    return error.message;
  }
  return "Something went wrong. Try connecting Spotify again.";
}

function takeSessionValue(key) {
  const value = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return value;
}

function addSummaryLine(container, label, value) {
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  dd.textContent = value;
  container.append(dt, dd);
}

function renderProfileSummary(profile) {
  const container = byId("profileSummary");
  container.replaceChildren();

  const heading = document.createElement("h4");
  heading.textContent = profile.displayName;
  container.append(heading);

  const text = document.createElement("div");
  text.className = "small muted";
  text.textContent = "Compact profile received from your own-phone Spotify authorization.";
  container.append(text);

  const details = document.createElement("dl");
  addSummaryLine(details, "Spotify account", profile.accountId);
  addSummaryLine(details, "Generated", profile.generatedAt);
  addSummaryLine(details, "Provenance", profile.provenance);
  addSummaryLine(details, "Top artists", String(profile.artists.length));
  addSummaryLine(details, "Top tracks", String(profile.tracks.length));
  addSummaryLine(details, "Genres", String(profile.genres.length));
  if (profile.artists.length > 0) {
    addSummaryLine(
      details,
      "Artists",
      profile.artists.slice(0, 3).map((artist) => artist.name).join(", "),
    );
  }
  if (profile.tracks.length > 0) {
    addSummaryLine(
      details,
      "Tracks",
      profile.tracks.slice(0, 3).map((track) => `${track.name} — ${track.artist}`).join("; "),
    );
  }
  if (profile.genres.length > 0) {
    addSummaryLine(details, "Genres", profile.genres.slice(0, 5).map((genre) => genre.name).join(", "));
  }
  container.append(details);
}

function renderQr(text) {
  const qrFactory = window.qrcode;
  if (typeof qrFactory !== "function") {
    throw new Error("QR renderer is unavailable.");
  }
  const qr = qrFactory(0, "L");
  qr.addData(text);
  qr.make();
  const svg = qr.createSvgTag({
    cellSize: 4,
    margin: 8,
    scalable: true,
    alt: { text: "Transfer QR code" },
  });
  byId("qrContainer").innerHTML = svg;
}

function renderResult(profile, code) {
  currentTransferCode = code;
  renderProfileSummary(profile);
  byId("transferCode").value = code;
  setHidden("qrError", true);
  try {
    renderQr(code);
    setHidden("qrError", true);
  } catch {
    byId("qrContainer").replaceChildren();
    byId("qrError").textContent = "QR could not be drawn on this browser. Copy the text code instead.";
    setHidden("qrError", false);
  }
  setHidden("resultSection", false);
  setHidden("connectSection", true);
  setHidden("statusMessage", true);
  setHidden("errorBox", true);
}

async function startSignIn() {
  clearResult();
  setHidden("errorBox", true);
  try {
    if (!window.isSecureContext) {
      throw new Error("Open this page over HTTPS to connect Spotify.");
    }
    const pkce = await createPkcePair();
    sessionStorage.setItem(VERIFIER_KEY, pkce.verifier);
    sessionStorage.setItem(STATE_KEY, pkce.state);
    const authorizeUrl = buildAuthorizeUrl({
      clientId: config.clientId.trim(),
      redirectUri: config.redirectUri,
      state: pkce.state,
      challenge: pkce.challenge,
    });
    window.location.assign(authorizeUrl);
  } catch (error) {
    showError(describeError(error));
  }
}

async function handleCallback(params) {
  let verifier = takeSessionValue(VERIFIER_KEY);
  const expectedState = takeSessionValue(STATE_KEY);
  try {
    window.history.replaceState(null, "", window.location.pathname);
  } catch {
    // History replacement is best effort; callback values are cleared from session storage above.
  }

  if (params.type === "error") {
    if (params.error === "access_denied") {
      showError("Spotify authorization was cancelled. Tap Connect Spotify to try again when you are ready.");
    } else {
      showError("Spotify authorization failed. Tap Connect Spotify to try again.");
    }
    return;
  }

  if (!verifier || !expectedState || params.state !== expectedState) {
    showError("Sign-in could not be verified. Please connect Spotify again from this page.");
    return;
  }

  showLoading("Connecting to Spotify on this phone and deriving your compact profile…");
  let accessToken = "";
  try {
    accessToken = await exchangeCode({
      clientId: config.clientId.trim(),
      redirectUri: config.redirectUri,
      code: params.code,
      verifier,
    });
    const profile = await fetchAndDeriveProfile({ accessToken });
    const code = await encodeProfile(profile);
    renderResult(profile, code);
  } catch (error) {
    showError(describeError(error));
  } finally {
    accessToken = "";
    verifier = "";
  }
}

async function copyCode() {
  if (!currentTransferCode) return;
  const status = byId("copyStatus");
  try {
    await navigator.clipboard.writeText(currentTransferCode);
    status.textContent = "Copied.";
  } catch {
    const textarea = byId("transferCode");
    textarea.focus();
    textarea.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    status.textContent = copied ? "Copied." : "Select the code and copy it manually.";
  }
}

function startOver() {
  clearResult();
  setHidden("errorBox", true);
  setHidden("statusMessage", true);
  setHidden("connectSection", false);
}

document.addEventListener("DOMContentLoaded", async () => {
  if (!isConfigured()) {
    setHidden("configError", false);
    setHidden("connectSection", true);
    setHidden("statusMessage", true);
    setHidden("errorBox", true);
    setHidden("resultSection", true);
    return;
  }
  byId("connectButton").addEventListener("click", startSignIn);
  byId("copyButton").addEventListener("click", copyCode);
  byId("startOverButton").addEventListener("click", startOver);

  const params = parseCallbackParams(window.location.search);
  if (params.type === "none") {
    showConnectSection();
  } else {
    await handleCallback(params);
  }
});
