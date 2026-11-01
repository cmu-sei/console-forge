//  ===BEGIN LICENSE===
//  Copyright 2025 Carnegie Mellon University. All rights reserved.
//  Released under an MIT (SEI)-style license. See the LICENSE.md file for license information.
//  ===END LICENSE===

// Test-only stand-in for the VMWare HTML Console SDK global. Specs import this; the library entry point doesn't.

export type FakeWmksHandler = (ev: unknown, data: unknown) => void;

export interface FakeWmksApi {
  register(event: string, handler: FakeWmksHandler): FakeWmksApi;
  connect(url: string): void;
  disconnect(): void;
  destroy(): void;
  grab(): void;
  ungrab(): void;
  updateScreen(): void;
  getConnectionState(): string;
  setOption(name: string, value: unknown): void;
  sendInputString(text: string): void;
}

export interface FakeWmksClient {
  hostElementId: string;
  options: Record<string, unknown>;
  api: FakeWmksApi;
  canvas?: HTMLCanvasElement;
  connectCalls: string[];
  handlers: Record<string, FakeWmksHandler[]>;
  disconnectCalled: boolean;
  destroyCalled: boolean;
  grabCalls: number;
  ungrabCalls: number;
  updateScreenCalls: number;
  setOptionCalls: [string, unknown][];
  sentInput: string[];
  state: string;
  /** Invokes every handler registered for the event, as the SDK would. */
  emit(event: string, data: unknown): void;
}

export interface FakeWmks {
  created: FakeWmksClient[];
  uninstall(): void;
}

/**
 * Installs a fake `window.WMKS`. Like the real SDK, each `createWMKS` appends a canvas to the host element
 * (found by id) and `destroy` removes it.
 */
export function installFakeWmks(): FakeWmks {
  const created: FakeWmksClient[] = [];
  const sdkHost = window as unknown as { WMKS?: unknown };

  sdkHost.WMKS = {
    version: "2.2.0",
    createWMKS: (hostElementId: string, options?: Record<string, unknown>) => {
      const host = document.getElementById(hostElementId);
      const canvas = host ? document.createElement("canvas") : undefined;
      if (host && canvas) {
        host.appendChild(canvas);
      }

      const client: FakeWmksClient = {
        hostElementId,
        options: { ...(options || {}) },
        canvas,
        connectCalls: [],
        handlers: {},
        disconnectCalled: false,
        destroyCalled: false,
        grabCalls: 0,
        ungrabCalls: 0,
        updateScreenCalls: 0,
        setOptionCalls: [],
        sentInput: [],
        state: "disconnected",
        emit: (event: string, data: unknown) => {
          for (const handler of client.handlers[event] || []) {
            handler({}, data);
          }
        },
        api: undefined as unknown as FakeWmksApi
      };

      const api: FakeWmksApi = {
        register: (event, handler) => {
          (client.handlers[event] ||= []).push(handler);
          return api;
        },
        connect: url => {
          client.connectCalls.push(url);
          client.state = "connecting";
        },
        disconnect: () => {
          client.disconnectCalled = true;
          client.state = "disconnected";
        },
        destroy: () => {
          client.destroyCalled = true;
          client.state = "disconnected";
          client.handlers = {};
          client.canvas?.remove();
        },
        grab: () => { client.grabCalls++; },
        ungrab: () => { client.ungrabCalls++; },
        updateScreen: () => { client.updateScreenCalls++; },
        getConnectionState: () => client.state,
        setOption: (name, value) => { client.setOptionCalls.push([name, value]); },
        sendInputString: text => { client.sentInput.push(text); }
      };

      client.api = api;
      created.push(client);
      return api;
    }
  };

  return {
    created,
    uninstall: () => { delete sdkHost.WMKS; }
  };
}

/** Lets an awaited SDK load and the connect() continuation run. */
export async function flushMicrotasks(turns = 10): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    await Promise.resolve();
  }
}
