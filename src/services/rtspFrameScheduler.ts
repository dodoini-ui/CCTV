/**
 * Global RTSP Frame Concurrency Scheduler
 *
 * Strictly limits simultaneous `/api/rtsp/frame` HTTP requests across ALL cameras
 * to at most `MAX_CONCURRENT_FRAME_FETCHES` (2) so Chrome/Edge's 6-connection
 * HTTP/1.1 per-origin limit is NEVER saturated. This guarantees JS chunks,
 * `/api/config/*`, `/api/ppe/detect`, and interactive UI actions never stall.
 *
 * Visible open Live View cameras are prioritized ahead of background AI-only cameras.
 */

const MAX_CONCURRENT_FRAME_FETCHES = 2;

interface QueuedFrameJob {
  priority: 'high' | 'low';
  signal?: AbortSignal;
  run: () => Promise<Response>;
  resolve: (resp: Response) => void;
  reject: (err: unknown) => void;
}

let activeCount = 0;
const highQueue: QueuedFrameJob[] = [];
const lowQueue: QueuedFrameJob[] = [];

function pumpQueue() {
  while (activeCount < MAX_CONCURRENT_FRAME_FETCHES) {
    const job = highQueue.shift() || lowQueue.shift();
    if (!job) break;

    if (job.signal?.aborted) {
      job.reject(new DOMException('Aborted', 'AbortError'));
      continue;
    }

    activeCount += 1;
    job
      .run()
      .then((resp) => job.resolve(resp))
      .catch((err) => job.reject(err))
      .finally(() => {
        activeCount = Math.max(0, activeCount - 1);
        pumpQueue();
      });
  }
}

export function scheduleRtspFrameFetch(
  url: string,
  options: {
    priority: 'high' | 'low';
    signal?: AbortSignal;
  }
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const fetchInit: RequestInit & { priority?: 'high' | 'low' | 'auto' } = {
      signal: options.signal,
      cache: 'no-store',
      priority: options.priority === 'high' ? 'auto' : 'low',
    };

    const job: QueuedFrameJob = {
      priority: options.priority,
      signal: options.signal,
      run: () => fetch(url, fetchInit),
      resolve,
      reject,
    };

    const queue = options.priority === 'high' ? highQueue : lowQueue;
    queue.push(job);

    if (options.signal) {
      options.signal.addEventListener(
        'abort',
        () => {
          const idx = queue.indexOf(job);
          if (idx !== -1) {
            queue.splice(idx, 1);
            reject(new DOMException('Aborted', 'AbortError'));
          }
        },
        { once: true }
      );
    }

    pumpQueue();
  });
}
