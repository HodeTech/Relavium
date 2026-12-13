// A passive observer installed after the actual worker register in a fresh process.
let sink;
export function initialize(port) {
  sink = port;
}
export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  sink.postMessage(url);
  return result;
}
