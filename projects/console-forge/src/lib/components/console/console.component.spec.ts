//  ===BEGIN LICENSE===
//  Copyright 2025 Carnegie Mellon University. All rights reserved.
//  Released under an MIT (SEI)-style license. See the LICENSE.md file for license information.
//  ===END LICENSE===

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ConsoleComponent } from './console.component';
import { provideConsoleForge } from '../../config/provide-console-forge';
import { Component, signal, viewChild, viewChildren } from '@angular/core';
import { By } from '@angular/platform-browser';
import { ConsoleClientFactoryService } from '../../services/console-clients/console-client-factory.service';
import { ConsoleClientService } from '../../services/console-clients/console-client.service';
import { VncConsoleClientService } from '../../services/console-clients/vnc-console-client/vnc-console-client.service';
import { WmksLoaderService } from '../../services/console-clients/vmware/wmks-loader.service';
import { ConsoleTileComponent } from '../console-tile/console-tile.component';
import { ConsoleComponentConfig } from '../../models/console-component-config';
import { WmksConnectionState, WmksEvents } from '../../shims/vmware-mks.models';
import { FakeWmks, FakeWmksClient, flushMicrotasks, installFakeWmks } from '../../shims/vmware-wmks.fake';
import { UserSettingsService } from '../../services/user-settings.service';

@Component({
    template: `<cf-console [config]="consoleConfig" [autoConnect]="false" />`,
    imports: [ConsoleComponent]
})
class TestHostComponent {
    consoleConfig = { url: 'ws://localhost:5900' };
    console = viewChild(ConsoleComponent);
}

describe('ConsoleComponent', () => {
    let fixture: ComponentFixture<TestHostComponent>;

    beforeEach(async () => {
        await TestBed
            .configureTestingModule({
                imports: [TestHostComponent],
                providers: [provideConsoleForge()]
            })
            .compileComponents();

        fixture = TestBed.createComponent(TestHostComponent);
        fixture.detectChanges();
    });

    it('should create', () => {
        expect(fixture.componentInstance.console()).toBeTruthy();
    });

    it('ignores a late rejection from an attempt replaced by a newer connection', async () => {
        let rejectFirst!: (error: Error) => void;
        const client = {
            connectionStatus: signal("disconnected"),
            supportedFeatures: signal({}),
            consoleClipboardUpdated: signal(""),
            connect: jasmine.createSpy().and.returnValues(
                new Promise<void>((_, reject) => rejectFirst = reject),
                Promise.resolve()
            ),
            dispose: () => Promise.resolve()
        } as unknown as ConsoleClientService;
        spyOn(TestBed.inject(ConsoleClientFactoryService), "get").and.returnValue(client);
        const component = fixture.componentInstance.console()!;
        const failures = jasmine.createSpy("connectFailed");
        component.connectFailed.subscribe(failures);
        const first = component.connect({ url: "wss://example.test/first", consoleClientType: "vnc" });
        await component.connect({ url: "wss://example.test/second", consoleClientType: "vnc" });
        rejectFirst(new Error("Old connection failed"));
        await first;
        expect(failures).not.toHaveBeenCalled();
    });
});

@Component({
    template: `
        @if (showFirst()) {
            <cf-console [config]="firstConfig" [autoConnect]="false" />
        }
        <cf-console [config]="secondConfig" [autoConnect]="false" />
        <cf-console-tile [config]="tileConfig()" />`,
    imports: [ConsoleComponent, ConsoleTileComponent]
})
class TwoConsolesHostComponent {
    showFirst = signal(true);
    firstConfig: ConsoleComponentConfig = { url: "wss://example.test/first", consoleClientType: "vmware" };
    secondConfig: ConsoleComponentConfig = { url: "wss://example.test/second", consoleClientType: "vmware" };
    tileConfig = signal<ConsoleComponentConfig | undefined>(undefined);
    consoles = viewChildren(ConsoleComponent);
}

describe('ConsoleComponent with several consoles on a page', () => {
    let fixture: ComponentFixture<TwoConsolesHostComponent>;
    let fake: FakeWmks;

    beforeEach(async () => {
        fake = installFakeWmks();
        await TestBed
            .configureTestingModule({
                imports: [TwoConsolesHostComponent],
                providers: [
                    provideConsoleForge(),
                    { provide: WmksLoaderService, useValue: { ensureLoaded: () => Promise.resolve() } }
                ]
            })
            .compileComponents();

        fixture = TestBed.createComponent(TwoConsolesHostComponent);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        fake.uninstall();
    });

    it('gives each VMware console its own WMKS client', async () => {
        const [first, second] = fixture.componentInstance.consoles();
        void first.connect(fixture.componentInstance.firstConfig);
        await flushMicrotasks();
        void second.connect(fixture.componentInstance.secondConfig);
        await flushMicrotasks();
        expect(fake.created.length).toBe(2);
        fake.created[0].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.CONNECTED });
        fake.created[1].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.CONNECTED });
        fixture.detectChanges();

        const statuses: (string | undefined)[] = [];
        second.connectionStatusChanged.subscribe(status => statuses.push(status));

        // closing the first console must leave the second one alone
        fixture.componentInstance.showFirst.set(false);
        fixture.detectChanges();
        await flushMicrotasks();
        fixture.detectChanges();

        expect(fake.created[0].destroyCalled).toBeTrue();
        expect(fake.created[1].destroyCalled).toBeFalse();
        expect(statuses).not.toContain("disconnected");
    });

    it('gives a console tile a client separate from the consoles', async () => {
        const [, second] = fixture.componentInstance.consoles();
        void second.connect(fixture.componentInstance.secondConfig);
        await flushMicrotasks();
        fake.created[0].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.CONNECTED });

        fixture.componentInstance.tileConfig.set({ url: "wss://example.test/tile", consoleClientType: "vmware" });
        fixture.detectChanges();
        await flushMicrotasks();

        expect(fake.created.length).toBe(2);
        await second.disconnect();
        expect(fake.created[1].disconnectCalled).toBeFalse();
        expect(fake.created[1].destroyCalled).toBeFalse();
    });

    it('gives each console its own VNC client', () => {
        const injectors = fixture.debugElement.queryAll(By.directive(ConsoleComponent)).map(el => el.injector);
        expect(injectors.length).toBe(2);
        const sameInstance = injectors[0].get(VncConsoleClientService) === injectors[1].get(VncConsoleClientService);
        expect(sameInstance).toBeFalse();
    });
});

@Component({
    template: `
        <cf-console [config]="config" [autoConnect]="false" [isViewOnly]="viewOnly()" />
        <cf-console-tile [config]="tileConfig()" />`,
    imports: [ConsoleComponent, ConsoleTileComponent]
})
class ViewOnlyHostComponent {
    viewOnly = signal(true);
    config: ConsoleComponentConfig = { url: "wss://example.test/vm", consoleClientType: "vmware" };
    tileConfig = signal<ConsoleComponentConfig | undefined>(undefined);
    console = viewChild.required(ConsoleComponent);
}

describe('ConsoleComponent view-only VMware consoles', () => {
    let fixture: ComponentFixture<ViewOnlyHostComponent>;
    let fake: FakeWmks;

    const resizeRequests = (client: FakeWmksClient) => [
        client.options["changeResolution"],
        ...client.setOptionCalls.filter(([name]) => name === "changeResolution").map(([, value]) => value)
    ];
    // the SDK gates its resize requests on fitGuest, which it only derives from changeResolution when it is created
    const fitGuestSettings = (client: FakeWmksClient) =>
        client.setOptionCalls.filter(([name]) => name === "fitGuest").map(([, value]) => value);

    beforeEach(async () => {
        fake = installFakeWmks();
        await TestBed
            .configureTestingModule({
                imports: [ViewOnlyHostComponent],
                providers: [
                    provideConsoleForge(),
                    { provide: WmksLoaderService, useValue: { ensureLoaded: () => Promise.resolve() } }
                ]
            })
            .compileComponents();

        fixture = TestBed.createComponent(ViewOnlyHostComponent);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        fake.uninstall();
    });

    it('never lets a view-only console resize the guest', async () => {
        void fixture.componentInstance.console().connect(fixture.componentInstance.config);
        await flushMicrotasks();
        fake.created[0].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.CONNECTED });
        fixture.detectChanges();
        await fixture.whenStable();

        // a settings change must not turn resizing back on either
        TestBed.inject(UserSettingsService).patch({ console: { attemptRemoteSessionResize: true } });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(resizeRequests(fake.created[0])).not.toContain(true);
        expect(fitGuestSettings(fake.created[0])).not.toContain(true);
    });

    it('resizes the guest again once the console leaves view-only', async () => {
        void fixture.componentInstance.console().connect(fixture.componentInstance.config);
        await flushMicrotasks();
        fake.created[0].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.CONNECTED });
        fixture.detectChanges();
        await fixture.whenStable();

        fixture.componentInstance.viewOnly.set(false);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(resizeRequests(fake.created[0]).at(-1)).toBeTrue();
        expect(fitGuestSettings(fake.created[0]).at(-1)).toBeTrue();
        // fitGuest has to be on before changeResolution triggers the SDK's resize
        const calls = fake.created[0].setOptionCalls.map(([name]) => name);
        expect(calls.lastIndexOf("fitGuest")).toBeLessThan(calls.lastIndexOf("changeResolution"));
    });

    it('takes focus away from the canvas when the console becomes view-only', async () => {
        fixture.componentInstance.viewOnly.set(false);
        fixture.detectChanges();
        void fixture.componentInstance.console().connect(fixture.componentInstance.config);
        await flushMicrotasks();
        fake.created[0].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.CONNECTED });
        fixture.detectChanges();
        await fixture.whenStable();

        const canvas = fake.created[0].canvas!;
        canvas.focus();
        expect(document.activeElement).toBe(canvas);

        fixture.componentInstance.viewOnly.set(true);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(document.activeElement).not.toBe(canvas);
    });

    it('never lets a console tile resize the guest', async () => {
        fixture.componentInstance.tileConfig.set({ url: "wss://example.test/tile", consoleClientType: "vmware" });
        fixture.detectChanges();
        await flushMicrotasks();
        fake.created[0].emit(WmksEvents.CONNECTION_STATE_CHANGE, { state: WmksConnectionState.CONNECTED });
        await flushMicrotasks();
        fixture.detectChanges();

        expect(resizeRequests(fake.created[0])).not.toContain(true);
    });
});

describe('ConsoleComponent client type resolution', () => {
    let fixture: ComponentFixture<TestHostComponent>;
    let factoryGet: jasmine.Spy;

    beforeEach(async () => {
        await TestBed
            .configureTestingModule({
                imports: [TestHostComponent],
                providers: [provideConsoleForge({ defaultConsoleClientType: "vmware" })]
            })
            .compileComponents();

        const client = {
            connectionStatus: signal("disconnected"),
            supportedFeatures: signal({}),
            consoleClipboardUpdated: signal(""),
            connect: () => Promise.resolve(),
            dispose: () => Promise.resolve()
        } as unknown as ConsoleClientService;
        factoryGet = spyOn(TestBed.inject(ConsoleClientFactoryService), "get").and.returnValue(client);

        fixture = TestBed.createComponent(TestHostComponent);
        fixture.detectChanges();
    });

    it('lets a console\'s own client type override the configured default', async () => {
        await fixture.componentInstance.console()!.connect({ url: "wss://example.test/vnc", consoleClientType: "vnc" });
        expect(factoryGet.calls.mostRecent().args[0]).toBe("vnc");
    });

    it('falls back to the configured default when the console has no type', async () => {
        await fixture.componentInstance.console()!.connect({ url: "wss://example.test/vm" });
        expect(factoryGet.calls.mostRecent().args[0]).toBe("vmware");
    });
});
