// Fences text from outside the workspace (CI logs, PR comments, webhook
// payloads) before it goes into a model prompt, so the model reads it as
// data. Used by workstreams D1b, D2 and G.

const SOURCE_UNSAFE = /[^a-z0-9-]/gu;
const CLOSING_TAG = /<\/untrusted/giu;

/**
 * `<untrusted source="...">` + text + `</untrusted>`. `source` is reduced to
 * `[a-z0-9-]`; a closing tag inside `text` is neutralised so the text can't
 * end the fence early.
 */
export const fenceUntrusted = (source: string, text: string): string => {
  const safeSource = source.toLowerCase().replace(SOURCE_UNSAFE, "");
  const safeText = text.replace(CLOSING_TAG, "&lt;/untrusted");
  return `<untrusted source="${safeSource}">\n${safeText}\n</untrusted>`;
};
