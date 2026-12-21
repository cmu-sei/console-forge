//  ===BEGIN LICENSE===
//  Copyright 2025 Carnegie Mellon University. All rights reserved.
//  Released under an MIT (SEI)-style license. See the LICENSE.md file for license information.
//  ===END LICENSE===

import { DOCUMENT } from '@angular/common';
import { Component, computed, effect, ElementRef, inject, Injector, input, OnDestroy, output, signal, Type, untracked, viewChild } from '@angular/core';
import { ConsoleComponentConfig } from '../../models/console-component-config';
import { ConsoleClientService } from '../../services/console-clients/console-client.service';
import { consoleClientProviders, ConsoleClientFactoryService } from '../../services/console-clients/console-client-factory.service';
import { ConsoleForgeConfig } from '../../config/console-forge-config';
import { UuidService } from '../../services/uuid.service';
import { LoggerService } from '../../services/logger.service';
import { FullScreenService } from '../../services/full-screen.service';
import { LogLevel } from '../../models/log-level';
import { ConsoleToolbarComponent } from '../console-toolbar/console-toolbar.component';
import { ConsoleToolbarComponentBase } from '../../models/console-toolbar-component-base';
import { BrowserNotificationsService } from '../../services/browser-notifications/browser-notifications.service';
import { ConsoleStatusComponent } from '../console-status/console-status.component';
import { UserSettingsService } from '../../services/user-settings.service';
import { ConsolePowerRequest } from '../../models/console-power-request';
import { CanvasRecorderService } from '../../services/canvas-recorder/canvas-recorder.service';
import { ClipboardService } from '../../services/clipboard/clipboard.service';
import { ConsoleComponentNetworkConfig } from '../../models/console-component-network-config';
import { CanvasService } from '../../services/canvas.service';
import { ConsoleConnectionStatus } from '../../models/console-connection-status';
import { ConsoleNetworkConnectionRequest } from '../../models/console-network-connection-request';
import { ConsoleNetworkDisconnectionRequest } from '../../models/console-network-disconnection-request';
import { ConsoleVmPowerState } from '../../models/console-vm-power-state';
import { ConsoleVmActivity } from '../../models/console-vm-activity';
import { ApplyToolbarThemeDirective } from '../../directives/apply-toolbar-theme.directive';

@Component({
  selector: 'cf-console',
  standalone: true,
  imports: [
    ConsoleStatusComponent,
    ApplyToolbarThemeDirective,
    ConsoleToolbarComponent
  ],
  providers: [
    // the console component has access to the canvas which is injected by 
    CanvasService,
    // each console gets its own client so consoles on the same page don't share a connection
    ...consoleClientProviders
  ],
  styleUrl: './console.component.scss',
  templateUrl: './console.component.html',
})
export class ConsoleComponent implements OnDestroy {
  // component I/O
  autoConnect = input(true);
  config = input.required<ConsoleComponentConfig>();
  isViewOnly = input(false);
  networkConfig = input<ConsoleComponentNetworkConfig>();
  toolbarComponent = input<Type<ConsoleToolbarComponentBase>>();
  toolbarDisabled = input<boolean>(false);
  vmPowerState = input<ConsoleVmPowerState>("unknown");
  vmActivity = input<ConsoleVmActivity | undefined>();

  connectFailed = output<Error>();
  connectionStatusChanged = output<ConsoleConnectionStatus | undefined>();
  consoleClipboardUpdated = output<string>();
  consoleRecorded = output<Blob>();
  ctrlAltDelSent = output<void>();
  localClipboardUpdated = output<ClipboardItem>();
  networkConnectionRequested = output<ConsoleNetworkConnectionRequest>();
  networkDisconnectRequested = output<ConsoleNetworkDisconnectionRequest | undefined>();
  powerOnRequested = output<void>();
  powerRequestSent = output<ConsolePowerRequest>();
  reconnectRequest = output<ConsoleComponentConfig>();
  screenshotCopied = output<Blob>();

  // services
  private readonly browserNotifications = inject(BrowserNotificationsService);
  private readonly canvasService = inject(CanvasService);
  private readonly clipboardService = inject(ClipboardService);
  private readonly consoleClientFactory = inject(ConsoleClientFactoryService);
  private readonly consoleForgeConfig = inject(ConsoleForgeConfig);
  private readonly document = inject(DOCUMENT);
  private readonly fullscreen = inject(FullScreenService);
  private readonly injector = inject(Injector);
  private readonly logger = inject(LoggerService);
  private readonly userSettingsService = inject(UserSettingsService);
  private readonly uuids = inject(UuidService);

  // viewkids
  protected readonly componentContainer = viewChild.required<ElementRef<HTMLElement>>("componentContainer");
  protected readonly consoleHostElement = viewChild.required<ElementRef<HTMLElement>>("consoleHost");

  // other component state
  protected readonly consoleClient = signal<ConsoleClientService | undefined>(undefined);
  private connectionAttempt = 0;
  protected readonly consoleClientConnectionStatus = computed(() => this.consoleClient()?.connectionStatus());
  protected readonly consoleHostBackgroundStyle = this.consoleForgeConfig.consoleBackgroundStyle || 'var(--cf-console-surface-color)';
  protected readonly consoleHostElementId = `cf-console-${this.uuids.get()}`;
  protected readonly isRecording = inject(CanvasRecorderService).isRecording;
  protected readonly toolbarEnabled = computed(() => {
    // toolbar is enabled if it hasn't been disabled locally or globally:
    return !(this.toolbarDisabled() || this.consoleForgeConfig.toolbar.disabled) &&
      // AND if a toolbar component has been specified either here or globally
      (this.toolbarComponent() || this.consoleForgeConfig.toolbar.component);
  });
  protected readonly userSettings = this.userSettingsService.settings;

  constructor() {
    // when config is provided and autoconnect is on, attempt to automatically connect
    effect(() => {
      const autoConnect = untracked(() => this.autoConnect());
      const currentConfig = this.config();

      if (autoConnect && currentConfig) {
        this.logger.log(LogLevel.DEBUG, "Autoconnecting...", currentConfig);
        this.connect(currentConfig).catch(err => this.reportConnectFailure(err));
      }
    });

    // clipboard events
    effect(() => {
      if (this.consoleClient()) {
        this.consoleClipboardUpdated.emit(this.consoleClient()!.consoleClipboardUpdated());
      }
    });

    effect(() => {
      const clipboardItem = this.clipboardService.localClipboardContentWritten();

      if (clipboardItem) {
        this.localClipboardUpdated.emit(clipboardItem);
      }
    });

    effect(() => {
      // all supported console clients inject a canvas into the doc. We provide it to the canvas service so it
      // can be consumed by other components (e.g. the ConsoleToolbarComponent and its implementations)
      if (this.consoleClientConnectionStatus() === "connected") {
        const canvas = this.resolveConsoleCanvas();
        if (canvas) {
          this.canvasService.setCanvas(canvas);
        } else {
          this.canvasService.clearCanvas();
        }
      }
    });

    // input changes
    effect(() => {
      // read values - this effect WILL happen when these values change
      const canvas = this.canvasService.canvas();
      const isViewOnly = this.isViewOnly();

      // this effect needs this information, but we don't want it to fire when these change
      const untrackedContext = untracked(() => ({
        consoleClient: this.consoleClient(),
        connectionStatus: this.consoleClientConnectionStatus(),
        supportsViewOnly: this.consoleClient()?.supportedFeatures()?.viewOnlyMode
      }));

      if (untrackedContext.consoleClient && untrackedContext.connectionStatus === "connected") {
        untrackedContext.consoleClient.setIsViewOnly(this.isViewOnly());

        if (!untrackedContext.supportsViewOnly && canvas) {
          // we need to manage the canvas' tabIndex because the current console client doesn't support
          // a view-only mode inherently
          canvas.tabIndex = isViewOnly ? -1 : 0;

          // a tabIndex of -1 only stops new focus; a canvas which already has it would keep taking keystrokes
          if (isViewOnly && this.document.activeElement === canvas) {
            canvas.blur();
          }
        }
      }
    });

    // output emitters
    effect(() => this.connectionStatusChanged.emit(this.consoleClientConnectionStatus()));
  }

  public async ngOnDestroy(): Promise<void> {
    ++this.connectionAttempt;
    if (this.consoleClient()) {
      await this.consoleClient()!.dispose();
    }
  }

  protected handleConsoleRecordingStarted(): Promise<void> {
    return this.browserNotifications.send({ title: "Recording Console", body: "This console is being screen-recorded. Hit \"Record\" again to stop." })
  }

  protected async handleCtrlAltDelSent(): Promise<void> {
    this.ctrlAltDelSent.emit();
    await this.browserNotifications.send({ title: "Ctrl + Alt + Del sent", body: "Sent a Ctrl + Alt + Del input to the remote machine." });
  }

  protected async handleFullscreen(): Promise<void> {
    if (!this.componentContainer()) {
      throw new Error("Can't manipulate fullscreen - can't find the host.");
    }

    if (!this.fullscreen.isAvailable()) {
      await this.fullscreen.exitFullscreen();
    }
    else {
      await this.fullscreen.tryFullscreen(this.componentContainer().nativeElement);
    }
  }

  protected handleReconnectRequest() {
    this.reconnectRequest.emit(this.config());
  }

  protected async handleScreenshotCopied(screenshotData: Blob): Promise<Blob> {
    this.screenshotCopied.emit(screenshotData);
    await this.browserNotifications.send({ title: "Screenshot copied", body: "A screenshot of this console has been copied to your clipboard." })
    return screenshotData;
  }

  // automatically invoked if autoConnect is on, but can also be manually invoked outside the component
  // if retrieved as a ViewChild or whatever
  // NOTE: we should really clean up this function and ensure that all signals it needs are passed to it as parameters. it's a little opaque,
  // but invoking this inside an effect above will cause it to happen whenever _any_ of its read effects change, and it reads a lot of them.
  public async connect(config: ConsoleComponentConfig) {
    const attempt = ++this.connectionAttempt;
    this.logger.log(LogLevel.DEBUG, "Connecting with config", config);

    const currentConnectionStatus = untracked(() => this.consoleClientConnectionStatus());
    if (currentConnectionStatus !== undefined && currentConnectionStatus !== "disconnected") {
      const currentConsoleClient = untracked(() => this.consoleClient());

      if (currentConsoleClient) {
        await currentConsoleClient.disconnect();
      }
    }
    if (attempt !== this.connectionAttempt) return;

    if (!config.url) {
      throw new Error("No url provided for console connection.");
    }

    if (!this.consoleHostElement().nativeElement) {
      throw new Error("Couldn't resolve the console host before connection.");
    }

    // resolve the console type: the console's own type wins, then the configured default (same order as ConsoleTileComponent)
    const clientType = config.consoleClientType || this.consoleForgeConfig.defaultConsoleClientType;
    if (!clientType) {
      throw new Error("Couldn't resolve the console client type. Did you specify a default using provideConsoleForgeConfig or pass a console type to this component?");
    }

    const client = this.consoleClientFactory.get(clientType, this.injector);
    this.consoleClient.update(() => client);

    // connect deliberately doesn't rethrow: a client failure is reported once, through an ERROR log plus
    // connectFailed. The pre-flight throws above are different on purpose — they reject this promise so a
    // manual `await connect(config)` sees a bad-argument error, and the autoConnect effect catches them and
    // routes them through the same reporter.
    try {
      await client.connect(config.url, {
        autoFocusOnConnect: config.autoFocusOnConnect,
        credentials: config.credentials,
        hostElement: this.consoleHostElement().nativeElement,
        isViewOnly: untracked(() => this.isViewOnly()),
      });
    }
    catch (err) {
      if (attempt === this.connectionAttempt) this.reportConnectFailure(err);
    }
  }

  private reportConnectFailure(error: unknown): void {
    const err = error instanceof Error ? error : new Error(String(error));
    this.logger.log(LogLevel.ERROR, "Console connection failed.", err);
    this.connectFailed.emit(err);
  }

  public async disconnect() {
    const attempt = ++this.connectionAttempt;
    this.logger.log(LogLevel.DEBUG, "Console component disconnect invoked.");
    await this.consoleClient()?.disconnect();
    if (attempt === this.connectionAttempt) this.consoleClient.update(() => undefined);
  }

  private resolveConsoleCanvas() {
    if (!this.document) {
      return null;
    }

    return (this.document.querySelector(`#${this.consoleHostElementId} canvas`) as HTMLCanvasElement) || undefined;
  }
}
