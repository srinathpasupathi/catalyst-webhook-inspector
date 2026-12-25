'use strict';

// Control characters other than tab, line feed and carriage return mean that it is not text.
const NOT_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// bytes: what was kept. size: what the sender sent. encoding: the content-encoding header.
function describeBody(bytes, size, keptSize, contentType, encoding) {
  const info = { size, kept: bytes.length, cut: size > keptSize, missing: bytes.length < keptSize, kind: 'empty', text: null, base64: '', json_error: null };
  if (!bytes.length) return info;
  info.base64 = bytes.toString('base64');
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!NOT_TEXT.test(text)) info.text = text;
  } catch {
    // Not UTF-8. If the end was cut off in the middle of a character, it counts as binary too.
  }
  info.kind = info.text === null ? 'binary' : 'text';
  // A compressed body is shown as it came, so nothing can be said about the JSON in it.
  const compressed = Boolean(encoding) && !/^identity$/i.test(encoding);
  if (/^application\/([\w.-]+\+)?json\b/i.test(contentType || '') && !info.cut && !compressed) {
    try {
      JSON.parse(info.text ?? '\0');
      info.kind = 'json';
    } catch {
      info.json_error = 'The sender calls this JSON, but it is not valid JSON.';
    }
  }
  return info;
}

module.exports = { describeBody };
