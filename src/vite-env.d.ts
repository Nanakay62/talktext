/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface AdeiLoaderApi {
  setProgress: (percent: number) => void;
  finish: () => void;
  fail: (message?: string) => void;
}

declare global {
  interface Window {
    AdeiLoader?: AdeiLoaderApi;
  }
}

export {};
