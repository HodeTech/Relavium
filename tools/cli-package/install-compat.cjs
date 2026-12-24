// The website installer and the external package consumer own their temporary
// projects. Keep the engine checks strict in both. SDK 1.32.2 and 1.32.3
// accept ^1.19.9 || ^2.0.5, but node-server 2.2.0 requires Node >=22.12.
// Limit the selection to these verified parents; never rewrite a new SDK's range.
module.exports = function installCompat(version) {
  const [major, minor] = version.split('.').map(Number);
  if (major !== 22 || minor >= 12) return {};
  const parent = '@modelcontextprotocol/sdk@1.32.2 || 1.32.3';
  const child = '@hono/node-server';
  const compatible = '~2.1.13';
  return {
    npm: { [parent]: { [child]: compatible } },
    pnpm: { [parent + '>' + child]: compatible },
  };
};
