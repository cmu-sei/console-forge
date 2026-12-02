//  ===BEGIN LICENSE===
//  Copyright 2025 Carnegie Mellon University. All rights reserved.
//  Released under an MIT (SEI)-style license. See the LICENSE.md file for license information.
//  ===END LICENSE===

import { TestBed } from '@angular/core/testing';

import { VmWareConsoleClientService } from './vmware-console-client.service';
import { WmksLoaderService } from './wmks-loader.service';
import { provideConsoleForge } from '../../../config/provide-console-forge';
import { WmksConnectionState, WmksEvents } from '../../../shims/vmware-mks.models';
import { ClipboardService } from '../../clipboard/clipboard.service';
import { UserSettingsService } from '../../user-settings.service';
import { FakeWmks, FakeWmksClient, flushMicrotasks, installFakeWmks } from '../../../shims/vmware-wmks.fake';

describe('VmWareConsoleClientService', () => {
  let service: VmWareConsoleClientService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideConsoleForge(), VmWareConsoleClientService]
    });
    service = TestBed.inject(VmWareConsoleClientService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});

describe('VmWareConsoleClientService teardown during connect', () => {
  let service: VmWareConsoleClientService;
  let fake: FakeWmks;
  let releaseLoader: () => void;
  let failLoader: (err: Error) => void;
  let hostElement: HTMLElement;

  beforeEach(() => {
    fake = installFakeWmks();
    const loading = new Promise<void>((resolve, reject) => {
      releaseLoader = resolve;
      failLoader = reject;
    });

    TestBed.configureTestingModule({
      providers: [
        provideConsoleForge(),
        VmWareConsoleClientService,
        { provide: WmksLoaderService, useValue: { ensureLoaded: () => loading } }
      ]
    });

    service = TestBed.inject(VmWareConsoleClientService);
    hostElement = document.createElement("div");
    hostElement.id = "cf-test-host";
    document.body.appendChild(hostElement);
  });

  afterEach(() => {
    hostElement.remove();
    // the SDK global is installed only for these tests and must not leak into other specs
    fake.uninstall();
  });

  it('does not create a client when disconnected while the SDK loads', async () => {
    const connecting = service.connect("wss://example.test/ticket/x", { hostElement });
    expect(service.connectionStatus()).toBe("connecting");

    await service.disconnect();
    releaseLoader();
    await expectAsync(connecting).toBeResolved();

    expect(fake.created.length).toBe(0);
    expect(service.connectionStatus()).toBe("disconnected");
  });

  it('does not report a caller-initiated teardown as a connection failure', async () => {
    const connecting = service.connect("wss://example.test/ticket/x", { hostElement });
    releaseLoader();

    // let connect() resume past its await on the SDK load. The transpiled async helper takes more than one
    // microtask turn, so tick a bounded number of times: the client count, not the turn count, is the contract.
    for (let tick = 0; tick < 10 && fake.created.length === 0; tick++) {
      await Promise.resolve();
    }

    expect(fake.created.length).toBe(1);

    await service.disconnect();
    expect(fake.created[0].disconnectCalled).toBeTrue();

    // the SDK's own state change arrives after the caller already tore the attempt down
    fake.created[0].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.DISCONNECTED });

    await expectAsync(connecting).toBeResolved();
    expect(service.connectionStatus()).toBe("disconnected");
  });

  it('returns to disconnected when the SDK fails to load', async () => {
    const connecting = service.connect("wss://example.test/ticket/x", { hostElement });

    failLoader(new Error("Couldn't load the VMWare HTML Console SDK."));

    await expectAsync(connecting).toBeRejectedWithError(/Console SDK/);
    expect(service.connectionStatus()).toBe("disconnected");
    expect(fake.created.length).toBe(0);
  });

  it('ignores SDK events from an older connection after a new attempt begins', async () => {
    const first = service.connect("wss://example.test/first", { hostElement });
    releaseLoader();
    for (let tick = 0; tick < 10 && fake.created.length === 0; tick++) await Promise.resolve();
    await service.disconnect();
    await first;
    const second = service.connect("wss://example.test/second", { hostElement });
    for (let tick = 0; tick < 10 && fake.created.length < 2; tick++) await Promise.resolve();
    fake.created[0].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.DISCONNECTED });
    expect(service.connectionStatus()).toBe("connecting");
    await service.disconnect();
    await second;
  });

  it('lets the caller of an abandoned connect carry on when a newer connect starts', async () => {
    const first = service.connect("wss://example.test/first", { hostElement });
    releaseLoader();
    for (let tick = 0; tick < 10 && fake.created.length === 0; tick++) await Promise.resolve();

    const second = service.connect("wss://example.test/second", { hostElement });
    for (let tick = 0; tick < 10 && fake.created.length < 2; tick++) await Promise.resolve();

    await expectAsync(first).toBeResolved();
    await service.disconnect();
    await second;
  });

  it("tells the SDK not to build its touch keypad, which ConsoleForge has no way to open", async () => {
    const connecting = service.connect("wss://example.test/ticket/x", { hostElement });
    releaseLoader();
    for (let tick = 0; tick < 10 && fake.created.length === 0; tick++) await Promise.resolve();

    expect(fake.created.length).toBe(1);
    expect(fake.created[0].options).toEqual(jasmine.objectContaining({ allowMobileExtendedKeypad: false }));

    await service.disconnect();
    await connecting;
  });
});

/** Connects a fresh service to a fake WMKS client and reports it connected. */
async function connectToFakeWmks(hostElement: HTMLElement, fake: FakeWmks): Promise<{ service: VmWareConsoleClientService; client: FakeWmksClient }> {
  const service = TestBed.inject(VmWareConsoleClientService);
  const connecting = service.connect("wss://example.test/ticket/x", { hostElement });
  await flushMicrotasks();
  const client = fake.created.at(-1)!;
  client.state = WmksConnectionState.CONNECTED;
  client.emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.CONNECTED });
  await connecting;
  return { service, client };
}

describe('VmWareConsoleClientService keyboard input', () => {
  let fake: FakeWmks;
  let hostElement: HTMLElement;
  let service: VmWareConsoleClientService;
  let client: FakeWmksClient;

  beforeEach(async () => {
    fake = installFakeWmks();
    TestBed.configureTestingModule({
      providers: [
        provideConsoleForge(),
        VmWareConsoleClientService,
        { provide: WmksLoaderService, useValue: { ensureLoaded: () => Promise.resolve() } }
      ]
    });
    hostElement = document.createElement("div");
    hostElement.id = "cf-test-keyboard-host";
    document.body.appendChild(hostElement);
    ({ service, client } = await connectToFakeWmks(hostElement, fake));
  });

  afterEach(async () => {
    await service.dispose();
    hostElement.remove();
    fake.uninstall();
  });

  it('keeps leading and trailing spaces in single-line text', async () => {
    await service.sendKeyboardInput("  pass word ");
    expect(client.sentInput).toEqual(["  pass word "]);
  });

  it('sends one Enter per line when the text ends with a newline', async () => {
    await service.sendKeyboardInput("first\nsecond\n");
    expect(client.sentInput).toEqual(["first\n", "second\n"]);
  });

  it('treats a Windows line ending as a single Enter', async () => {
    await service.sendKeyboardInput("first\r\nsecond");
    expect(client.sentInput.join("")).not.toContain("\r");
    expect(client.sentInput).toEqual(["first\n", "second\n"]);
  });

  it('keeps the Enter on single-line text that ends with a newline', async () => {
    await service.sendKeyboardInput("password\n");
    expect(client.sentInput).toEqual(["password\n"]);
  });
});

describe('VmWareConsoleClientService across reconnects', () => {
  let fake: FakeWmks;
  let hostElement: HTMLElement;
  let services: VmWareConsoleClientService[];
  let activeListeners: Set<string>;
  let restoreListenerTracking: () => void;

  /** Tracks which listeners are still attached to a target, the same way the browser matches them for removal. */
  function trackListeners(target: EventTarget, label: string): () => void {
    const add = target.addEventListener;
    const remove = target.removeEventListener;
    const ids = new Map<unknown, number>();
    const key = (type: string, listener: unknown) => {
      if (!ids.has(listener)) ids.set(listener, ids.size);
      return `${label}:${type}:${ids.get(listener)}`;
    };

    target.addEventListener = function (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
      activeListeners.add(key(type, listener));
      return add.call(this, type, listener, options);
    };
    target.removeEventListener = function (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
      activeListeners.delete(key(type, listener));
      return remove.call(this, type, listener, options);
    };

    return () => {
      target.addEventListener = add;
      target.removeEventListener = remove;
    };
  }

  const ourListeners = (...types: string[]) => [...activeListeners].filter(entry => types.some(type => entry.includes(`:${type}:`)));

  beforeEach(() => {
    fake = installFakeWmks();
    services = [];
    activeListeners = new Set();
    TestBed.configureTestingModule({
      providers: [
        provideConsoleForge(),
        VmWareConsoleClientService,
        { provide: WmksLoaderService, useValue: { ensureLoaded: () => Promise.resolve() } }
      ]
    });
    hostElement = document.createElement("div");
    hostElement.id = "cf-test-reconnect-host";
    document.body.appendChild(hostElement);
    const restoreWindow = trackListeners(window, "window");
    const restoreDocument = trackListeners(document, "document");
    restoreListenerTracking = () => { restoreWindow(); restoreDocument(); };
  });

  afterEach(async () => {
    restoreListenerTracking();
    for (const service of services) await service.dispose();
    hostElement.remove();
    fake.uninstall();
  });

  async function connect() {
    const result = await connectToFakeWmks(hostElement, fake);
    services.push(result.service);
    return result;
  }

  it('removes its window and document listeners on disconnect', async () => {
    const { service } = await connect();
    expect(ourListeners("resize", "fullscreenchange").length).toBeGreaterThan(0);

    await service.disconnect();

    expect(ourListeners("resize", "fullscreenchange")).toEqual([]);
  });

  it('grabs input once per canvas focus after reconnecting', async () => {
    const { service } = await connect();
    await service.disconnect();
    const { client } = await connectToFakeWmks(hostElement, fake);

    client.canvas!.dispatchEvent(new FocusEvent("focus"));

    expect(client.grabCalls).toBe(1);
  });

  it('copies console clipboard text once after reconnecting', async () => {
    const copyText = spyOn(TestBed.inject(ClipboardService), "copyText").and.resolveTo();
    TestBed.inject(UserSettingsService).patch({ console: { allowCopyToLocalClipboard: true } });
    const { service } = await connect();
    await service.disconnect();
    const { client } = await connectToFakeWmks(hostElement, fake);

    client.emit(WmksEvents.COPY, "copied on the VM");

    expect(copyText).toHaveBeenCalledTimes(1);
  });

  it('still reports console clipboard text when the browser has no clipboard API', async () => {
    // navigator.clipboard is undefined on non-secure (plain http) origins
    spyOnProperty(navigator, "clipboard").and.returnValue(undefined as unknown as Clipboard);
    TestBed.inject(UserSettingsService).patch({ console: { allowCopyToLocalClipboard: true } });
    const { service, client } = await connect();

    expect(() => client.emit(WmksEvents.COPY, "copied on the VM")).not.toThrow();
    expect(service.consoleClipboardUpdated()).toBe("copied on the VM");
  });

  it('starts a fresh WMKS widget after the SDK reports a dropped connection', async () => {
    const { client: first } = await connect();
    first.emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.DISCONNECTED });
    const { client: second } = await connectToFakeWmks(hostElement, fake);

    second.canvas!.dispatchEvent(new FocusEvent("focus"));

    expect(first.destroyCalled).toBeTrue();
    expect(second.grabCalls).toBe(1);
  });
});
