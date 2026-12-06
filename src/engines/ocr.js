import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import modelPath from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';

const absolute = path => new URL(path, location.href).href;

export async function withOcr(signal, run) {
  signal?.throwIfAborted();
  const { createWorker, OEM } = await import('tesseract.js');
  signal?.throwIfAborted();
  let rejectJob;
  const interrupted = new Promise((_, reject) => { rejectJob = reject; });
  const onAbort = () => rejectJob(signal.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  let worker;
  try {
    const loading = createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: absolute(workerPath),
      workerBlobURL: false,
      corePath: absolute(corePath),
      langPath: new URL('.', absolute(modelPath)).href,
      errorHandler: value => rejectJob(new Error(String(value))),
    }).then(result => {
      if (signal?.aborted) void result.terminate();
      return result;
    });
    worker = await Promise.race([loading, interrupted]);
    return await Promise.race([run(worker), interrupted]);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await worker?.terminate();
  }
}
