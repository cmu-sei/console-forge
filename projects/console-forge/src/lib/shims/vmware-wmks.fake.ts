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
  /** Every handler bound to the client's widget, including those of earlier clients sharing it. */
  handlers: Record<string, FakeWmksHandler[]>;
  disconnectCalled: boolean;
  destroyCalled: boolean;
  grabCalls: number;
  ungrabCalls: number;
  updateScreenCalls: number;
  setOptionCalls: [string, unknown][];
  sentInput: string[];
  state: string;
  /** Invokes every handler bound to the widget for the event, as the SDK would. */
  emit(event: string, data: unknown): void;
}

export interface FakeWmks {
  created: FakeWmksClient[];
  uninstall(): void;
}

interface FakeWmksWidget {
  canvas?: HTMLCanvasElement;
  handlers: Record<string, FakeWmksHandler[]>;
}

/**
 * Installs a fake `window.WMKS` which models how SDK 2.2.0 treats the host element:
 * - `createWMKS` builds a widget (and its canvas) on the host the first time. Called again on a host whose
 *   widget was never destroyed, it reuses that widget and canvas, and the new client's handlers are bound
 *   alongside the old client's, which keep firing.
 * - `disconnect` closes the connection but leaves the widget in place; only `destroy` removes it.
 */
export function installFakeWmks(): FakeWmks {
  const created: FakeWmksClient[] = [];
  const widgets = new Map<string, FakeWmksWidget>();
  const sdkHost = window as unknown as { WMKS?: unknown };

  sdkHost.WMKS = {
    version: "2.2.0",
    createWMKS: (hostElementId: string, options?: Record<string, unknown>) => {
      let widget = widgets.get(hostElementId);
      if (!widget) {
        const host = document.getElementById(hostElementId);
        const newCanvas = host ? document.createElement("canvas") : undefined;
        if (host && newCanvas) {
          host.appendChild(newCanvas);
        }

        widget = { canvas: newCanvas, handlers: {} };
        widgets.set(hostElementId, widget);
      }

      const canvas = widget.canvas;
      const liveWidget = widget;

      const client: FakeWmksClient = {
        hostElementId,
        options: { ...(options || {}) },
        canvas,
        connectCalls: [],
        handlers: liveWidget.handlers,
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
          for (const event of Object.keys(liveWidget.handlers)) {
            delete liveWidget.handlers[event];
          }
          liveWidget.canvas?.remove();
          if (widgets.get(hostElementId) === liveWidget) {
            widgets.delete(hostElementId);
          }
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
