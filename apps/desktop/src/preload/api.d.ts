export {};

declare global {
  interface Window {
    paperdeck: {
      invoke: (channel: string, ...args: unknown[]) => Promise<any>;
      onInboxChanged: (cb: () => void) => () => void;
    };
  }
}
