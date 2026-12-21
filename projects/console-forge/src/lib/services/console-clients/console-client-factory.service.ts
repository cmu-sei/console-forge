//  ===BEGIN LICENSE===
//  Copyright 2025 Carnegie Mellon University. All rights reserved.
//  Released under an MIT (SEI)-style license. See the LICENSE.md file for license information.
//  ===END LICENSE===

import { Injectable, Injector, Provider, Type, untracked } from '@angular/core';
import { ConsoleClientService } from './console-client.service';
import { ConsoleClientType } from '../../models/console-client-type';
import { VncConsoleClientService } from './vnc-console-client/vnc-console-client.service';
import { VmWareConsoleClientService } from './vmware/vmware-console-client.service';

/**
 * Console clients hold one live connection each, so they're never app-wide singletons. Every component which
 * hosts a console lists these in its own `providers`, which gives it a client of its own that's destroyed
 * along with it.
 */
export const consoleClientProviders: Provider[] = [VmWareConsoleClientService, VncConsoleClientService];

@Injectable({ providedIn: 'root' })
export class ConsoleClientFactoryService {
  /**
   * @param consoleClientType The kind of client to resolve.
   * @param injector The injector of the component hosting the console. It must provide
   * {@link consoleClientProviders}, so each console gets its own client rather than sharing one.
   */
  get(consoleClientType: ConsoleClientType, injector: Injector): ConsoleClientService {
    switch (consoleClientType) {
      case "vmware": {
        const client = this.resolve(injector, VmWareConsoleClientService);
        if (!client) {
          throw new Error(`Couldn't resolve instance from injector token ${VmWareConsoleClientService}`);
        }

        return client;
      }
      case "vnc": {
        const client = this.resolve(injector, VncConsoleClientService);
        if (!client) {
          throw new Error(`Couldn't resolve instance from injector token ${VncConsoleClientService}`);
        }

        return client;
      }
      default:
        throw new Error(`Console type ${consoleClientType} NYI`);
    }
  }

  private resolve<T>(injector: Injector, token: Type<T>): T {
    // components connect from inside effects, and the first resolution constructs the client, whose own
    // effects can't be created inside a reactive context
    return untracked(() => injector.get(token));
  }
}
