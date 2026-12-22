/**
 * Retire quoted worker handles in already sanitized text. Removed controls
 * can join a split handle, and punctuation or emphasis can touch either end.
 * Match the generated form directly and consult the owner's lookup only for
 * alternate labels. Never scan the worker tree for each character.
 */
export function retireWorkerReferences(text: string, known: (id: string) => boolean): string {
  return text
    .replace(/adaptive-[0-9a-f]{32}/giu, '[project review]')
    .replace(/choice-[0-9a-f]{32}/giu, '[model choice]')
    .replace(/work-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu, '[worker]')
    .replace(/\bwork-[a-zA-Z0-9_-]+/gu, (id) => (known(id) ? '[worker]' : id));
}
