// Copyright 2026 Carnegie Mellon University. All Rights Reserved.
// Released under a MIT (SEI)-style license. See LICENSE.md in the project root for license information.

import { Component, computed, effect, ElementRef, inject, Injector, input, output, viewChild } from '@angular/core';
import { ConsoleStatusComponent } from '../console-status/console-status.component';
import { ConsoleComponentConfig } from '../../models/console-component-config';
import { ConsoleConnectionStatus } from '../../models/console-connection-status';
import { ConsoleClientService } from '../../services/console-clients/console-client.service';
import { ConsoleForgeConfig } from '../../config/console-forge-config';
import { consoleClientProviders, ConsoleClientFactoryService } from '../../services/console-clients/console-client-factory.service';
import { UuidService } from '../../services/uuid.service';
import { LoggerService } from '../../services/logger.service';
import { LogLevel } from '../../models/log-level';

@Component({
  selector: 'cf-console-tile',
  imports: [
    ConsoleStatusComponent
  ],
  providers: [
    // each tile gets its own client so it doesn't share a connection with other tiles or consoles
    ...consoleClientProviders
  ],
  templateUrl: './console-tile.component.html',
  styleUrl: './console-tile.component.scss'
})
export class ConsoleTileComponent {
  public config = input<ConsoleComponentConfig>();
  public clicked = output<ConsoleComponentConfig | undefined>();
  public connectFailed = output<Error>();
  public connectionStatus = output<ConsoleConnectionStatus>();
  public reconnectRequest = output<ConsoleComponentConfig | undefined>();

  private readonly cfConfig = inject(ConsoleForgeConfig);
  private readonly consoleClientFactory = inject(ConsoleClientFactoryService);
  private readonly injector = inject(Injector);
  private readonly consoleHostElement = viewChild<ElementRef<HTMLElement>>("consoleHost");
  private readonly logger = inject(LoggerService);
  private readonly uuids = inject(UuidService);

  protected consoleClient?: ConsoleClientService;
  protected readonly consoleClientType = computed(() => this.config()?.consoleClientType || this.cfConfig.defaultConsoleClientType);

  // even though nothing here explicitly references this, every console host element needs an ID
  // because the vmware client relies on the ID, not the element reference, to create its canvas
  protected consoleHostElementId = "console-host-tile-" + this.uuids.get();

  constructor() {
    // auto-connect on config
    effect(() => {
      const config = this.config();
      const consoleHostElement = this.consoleHostElement();

      if (!config || !consoleHostElement) {
        return;
      }

      this.logger.log(LogLevel.DEBUG, "Reconnecting console tile with config", config);
      this.connect(consoleHostElement!.nativeElement).catch(err => this.reportConnectFailure(err));
    });

    // emit console connection status changes
    effect(() => {
      const status = this.consoleClient?.connectionStatus();

      if (status) {
        this.connectionStatus.emit(status);
      }
    })
  }

  private async connect(hostElement: HTMLElement) {
    const connectionConfig = this.config()!;

    if (!connectionConfig.url) {
      throw new Error("No url provided for console connection.");
    }

    if (!hostElement) {
      throw new Error("Couldn't resolve the console host before connection.");
    }

    this.consoleClient = this.consoleClientFactory.get(this.consoleClientType()!, this.injector);
    await this.consoleClient.connect(connectionConfig.url, {
      autoFocusOnConnect: false,
      credentials: connectionConfig.credentials,
      hostElement: hostElement,
      isViewOnly: true
    });

    await this.consoleClient.setIsViewOnly(true);
  }

  private reportConnectFailure(error: unknown): void {
    const err = error instanceof Error ? error : new Error(String(error));
    this.logger.log(LogLevel.ERROR, "Console tile connection failed.", err);
    this.connectFailed.emit(err);
  }
}
