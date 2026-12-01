export const TORRENT_TRACKERS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.btorrent.xyz',
  'wss://tracker.webtorrent.dev',
  'wss://tracker.files.fm:7073/announce'
];

export interface TorrentFileHandle {
  name: string;
  path: string;
  length: number;
  progress: number;
  done: boolean;
  blob(): Promise<Blob>;
}

export interface TorrentHandle {
  infoHash: string;
  name: string;
  magnetURI: string;
  paused: boolean;
  done: boolean;
  ready: boolean;
  progress: number;
  downloaded: number;
  uploaded: number;
  length: number;
  downloadSpeed: number;
  uploadSpeed: number;
  ratio: number;
  numPeers: number;
  timeRemaining: number;
  files: TorrentFileHandle[];
  on(event: string, listener: (...args: any[]) => void): void;
  destroy(opts?: unknown, callback?: () => void): void;
  pause(): void;
  resume(): void;
}

export interface TorrentClientHandle {
  torrents: TorrentHandle[];
  downloadSpeed: number;
  uploadSpeed: number;
  add(input: string | Uint8Array, options?: { paused?: boolean }, callback?: (torrent: TorrentHandle) => void): TorrentHandle;
  seed(input: File | File[], options?: { name?: string }, callback?: (torrent: TorrentHandle) => void): TorrentHandle;
  destroy(callback?: () => void): void;
}

export interface TorrentClientConstructor {
  new (options?: { maxConns?: number; tracker?: { announce?: string[]; rtcConfig?: RTCConfiguration } }): TorrentClientHandle;
}

interface TorrentWindow extends Window {
  WebTorrent?: TorrentClientConstructor;
  __nearTorrentLoad?: Promise<void>;
  __nearTorrentError?: string | null;
}

let pending: Promise<TorrentClientConstructor> | null = null;

export function resetEngine() {
  if (typeof window === 'undefined') return;
  const win = window as TorrentWindow;
  win.__nearTorrentLoad = undefined;
  win.__nearTorrentError = null;
  document.querySelector('script[data-near-torrent-engine]')?.remove();
  pending = null;
}

export function loadEngine(): Promise<TorrentClientConstructor> {
  if (typeof window === 'undefined') return Promise.reject(new Error('The torrent engine needs a browser.'));
  const win = window as TorrentWindow;
  if (win.WebTorrent) return Promise.resolve(win.WebTorrent);
  if (pending) return pending;

  pending = new Promise<TorrentClientConstructor>((resolve, reject) => {
    let settled = false;
    let timer = 0;
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('neartorrent:engine', onEngine);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else if (win.WebTorrent) resolve(win.WebTorrent);
      else reject(new Error(win.__nearTorrentError || 'The torrent engine could not start.'));
    };
    function onEngine() { finish(win.WebTorrent ? undefined : new Error(win.__nearTorrentError || 'The torrent engine could not start.')); }

    if (win.__nearTorrentError) {
      finish(new Error(win.__nearTorrentError));
      return;
    }

    window.addEventListener('neartorrent:engine', onEngine);
    if (!document.querySelector('script[data-near-torrent-engine]')) {
      const script = document.createElement('script');
      script.src = '/apps/near-torrent/engine.js';
      script.async = true;
      script.dataset.nearTorrentEngine = '';
      script.onerror = () => finish(new Error('The torrent engine file could not be loaded.'));
      document.head.appendChild(script);
    }
    timer = window.setTimeout(() => finish(new Error('The torrent engine took too long to start.')), 20000);
  }).catch((error: unknown) => {
    pending = null;
    throw error instanceof Error ? error : new Error('The torrent engine could not start.');
  });

  return pending;
}

export function createTorrentClient(Constructor: TorrentClientConstructor) {
  return new Constructor({
    maxConns: 55,
    tracker: {
      announce: TORRENT_TRACKERS,
      rtcConfig: {
        iceServers: [
          { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
          { urls: 'stun:stun.cloudflare.com:3478' }
        ]
      }
    }
  });
}

export function magnetInfoHash(link: string) {
  const match = link.match(/urn:btih:([a-f0-9]{40})(?:[&?]|$)/i);
  return match ? match[1].toLowerCase() : '';
}
