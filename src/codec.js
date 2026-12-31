import {
  CODE_PREFIX,
  MAX_CODE_LENGTH,
  MAX_COMPRESSED_BYTES,
  MAX_JSON_BYTES,
  TransferCodeError,
  assertNoForbiddenKeys,
  validateProfile,
} from "./schema.js";

const CODE_RE = /^HTSR([0-9]+)\.([A-Za-z0-9_-]+)\.([0-9a-fA-F]{8})$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

let crcTable = null;

function getCrcTable() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }
  return crcTable;
}

export function crc32(bytes) {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function base64UrlEncode(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(text) {
  if (typeof text !== "string" || !BASE64URL_RE.test(text)) {
    throw new TransferCodeError("MALFORMED", "Transfer code data is not valid base64url.");
  }
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  let binary;
  try {
    binary = atob(padded);
  } catch {
    throw new TransferCodeError("MALFORMED", "Transfer code data is not valid base64url.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream === "undefined") {
    throw new TransferCodeError(
      "BROWSER_UNSUPPORTED",
      "This browser cannot compress transfer codes. Update your browser and try again.",
    );
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflateRawBounded(bytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new TransferCodeError(
      "BROWSER_UNSUPPORTED",
      "This browser cannot read compressed transfer codes. Update your browser and try again.",
    );
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_JSON_BYTES) {
        throw new TransferCodeError("OVERSIZED", "Decompressed profile is too large.");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof TransferCodeError) throw error;
    throw new TransferCodeError("MALFORMED", "Transfer payload could not be decompressed.");
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export async function encodeProfile(profile) {
  validateProfile(profile);
  const json = JSON.stringify(profile);
  const jsonBytes = new TextEncoder().encode(json);
  if (jsonBytes.length > MAX_JSON_BYTES) {
    throw new TransferCodeError("OVERSIZED", "Profile payload is too large.");
  }
  const compressed = await deflateRaw(jsonBytes);
  if (compressed.length > MAX_COMPRESSED_BYTES) {
    throw new TransferCodeError("OVERSIZED", "Compressed profile is too large.");
  }
  const data = base64UrlEncode(compressed);
  const checksum = crc32(compressed).toString(16).padStart(8, "0");
  const code = `${CODE_PREFIX}.${data}.${checksum}`;
  if (code.length > MAX_CODE_LENGTH) {
    throw new TransferCodeError("TOO_LONG", "Transfer code exceeds the length limit.");
  }
  return code;
}

export async function decodeProfile(rawCode) {
  const code = typeof rawCode === "string" ? rawCode.trim() : "";
  if (!code) {
    throw new TransferCodeError("EMPTY", "Transfer code is empty.");
  }
  if (code.length > MAX_CODE_LENGTH) {
    throw new TransferCodeError("TOO_LONG", "Transfer code exceeds the length limit.");
  }
  const match = CODE_RE.exec(code);
  if (!match) {
    throw new TransferCodeError("MALFORMED", "Transfer code is malformed.");
  }
  if (match[1] !== "1") {
    throw new TransferCodeError("UNSUPPORTED_VERSION", "Unsupported transfer code version.");
  }
  const compressed = base64UrlDecode(match[2]);
  if (compressed.length === 0) {
    throw new TransferCodeError("MALFORMED", "Transfer code has no payload.");
  }
  if (compressed.length > MAX_COMPRESSED_BYTES) {
    throw new TransferCodeError("OVERSIZED", "Compressed profile is too large.");
  }
  const expected = match[3].toLowerCase();
  const actual = crc32(compressed).toString(16).padStart(8, "0");
  if (expected !== actual) {
    throw new TransferCodeError("CHECKSUM_MISMATCH", "Transfer code checksum failed.");
  }
  const jsonBytes = await inflateRawBounded(compressed);
  let json;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(jsonBytes);
  } catch {
    throw new TransferCodeError("MALFORMED", "Transfer payload is not valid UTF-8.");
  }
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new TransferCodeError("MALFORMED", "Transfer payload is not valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TransferCodeError("INVALID_SCHEMA", "Transfer payload must be a JSON object.");
  }
  assertNoForbiddenKeys(parsed);
  validateProfile(parsed);
  return parsed;
}
