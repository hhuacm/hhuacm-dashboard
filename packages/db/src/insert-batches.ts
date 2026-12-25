// Keep each INSERT below libSQL's bound parameter limit. The caller owns
// the transaction when the batches need to form a single snapshot.
const batchSize = 300;

export function* insertBatches<T>(rows: readonly T[]) {
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    yield rows.slice(offset, offset + batchSize);
  }
}
