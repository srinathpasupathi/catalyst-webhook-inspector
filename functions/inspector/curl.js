'use strict';

// Makes a curl command from a stored request, for sh, bash and zsh. Everything in it can come from
// a stranger, and you are about to paste it into your terminal.
//
// This one function runs in two places: the page has its source text, and the tests run its
// commands in real shells. So it must not use anything from outside itself.
function buildCurl(request, target) {
  // Nothing has a special meaning inside single quotes. A single quote itself ends them, so it
  // is written as: close, \', open again. The same for !, because an interactive bash can look for
  // a command from its history there, even inside quotes.
  const quote = (text) => `'${text.replace(/['!]/g, "'\\$&'")}'`;
  const args = [];
  const leftOut = [];

  // -g: curl does not read [] and {} as patterns. --path-as-is: it does not tidy up /../
  const address = target.replace(/\/+$/, '') + request.path + (request.query === null ? '' : `?${request.query}`);
  const url = address.replace(/[^\x21-\x7e]|[#'\\]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
  args.push('curl -g --path-as-is', `-X ${quote(request.method)}`, `--url ${quote(url)}`);

  const names = new Set();
  for (const [name, value] of request.headers) {
    // Control characters could act on the terminal, and other characters would arrive changed.
    if (!/^[a-z0-9-]+$/.test(name) || /[^\x20-\x7e]/.test(value)) {
      leftOut.push(name);
      continue;
    }
    names.add(name);
    // "name;" sends an empty header. "name:" would remove it.
    args.push(`-H ${quote(value === '' ? `${name};` : `${name}: ${value}`)}`);
  }
  // curl adds these by itself. Remove them if the sender did not send them.
  for (const name of ['user-agent', 'accept', ...(request.body.kind === 'empty' ? [] : ['content-type'])]) {
    if (!names.has(name)) args.push(`-H '${name}:'`);
  }

  let before = '';
  if (request.body.kind !== 'empty') {
    const { text, base64 } = request.body;
    // Plain ASCII text stays readable. Everything else goes in as Base64: control characters can
    // act on the terminal, and some shells lose count of the quotes after a letter such as \u00fc.
    const readable = text !== null && /^[\n\x20-\x7e]*$/.test(text);
    if (readable) {
      args.push(`--data-raw ${quote(text)}`); // not --data: that reads a file when the text starts with @
    } else {
      before = `printf %s '${base64.replace(/[^A-Za-z0-9+/=]/g, '')}' | base64 -d | `;
      args.push('--data-binary @-');
    }
  }
  return { command: before + args.join(' \\\n  '), leftOut };
}

module.exports = { buildCurl };
