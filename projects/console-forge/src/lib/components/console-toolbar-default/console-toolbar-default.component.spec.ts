//  ===BEGIN LICENSE===
//  Copyright 2025 Carnegie Mellon University. All rights reserved.
//  Released under an MIT (SEI)-style license. See the LICENSE.md file for license information.
//  ===END LICENSE===

import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ConsoleToolbarDefaultComponent } from './console-toolbar-default.component';
import { provideConsoleForge } from '../../config/provide-console-forge';
import { signal } from '@angular/core';
import { ConsoleToolbarContext } from '../../models/console-toolbar-context';
import { ConsoleSupportedFeatures } from '../../models/console-supported-features';
import { UserSettingsService } from '../../services/user-settings.service';

describe('ConsoleToolbarDefaultComponent', () => {
  let component: ConsoleToolbarDefaultComponent;
  let fixture: ComponentFixture<ConsoleToolbarDefaultComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ConsoleToolbarDefaultComponent],
      providers: [provideConsoleForge()]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ConsoleToolbarDefaultComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

describe('ConsoleToolbarDefaultComponent while disconnected', () => {
  let fixture: ComponentFixture<ConsoleToolbarDefaultComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ConsoleToolbarDefaultComponent],
      providers: [provideConsoleForge()]
    }).compileComponents();

    const context = {
      clipboard: { consoleClipboardText: signal(""), sendTextToConsoleClipboard: () => Promise.resolve() },
      console: {
        copyScreenshot: () => Promise.resolve(),
        recordScreenStart: () => undefined,
        recordScreenStop: () => Promise.resolve(new Blob()),
        sendCtrlAltDel: () => Promise.resolve(),
        sendKeyboardInput: () => Promise.resolve(),
        sendPowerRequest: () => Promise.resolve(),
        sendReconnectRequest: () => Promise.resolve(),
        supportedFeatures: signal<ConsoleSupportedFeatures>({
          clipboardAutomaticLocalCopy: false,
          clipboardRemoteWrite: true,
          onScreenKeyboard: true,
          powerManagement: false,
          viewOnlyMode: false
        }),
        toggleFullscreen: () => Promise.resolve()
      },
      networks: { config: signal(undefined), connectionRequested: () => undefined, disconnectRequested: () => undefined },
      state: {
        activeConsoleRecording: signal(undefined),
        isConnected: signal(false),
        isFullscreenAvailable: signal(false),
        isManualReconnectAvailable: signal(false),
        isRecordingAvailable: signal(false),
        isViewOnly: signal(false)
      },
      userSettings: TestBed.inject(UserSettingsService)
    } as ConsoleToolbarContext;

    fixture = TestBed.createComponent(ConsoleToolbarDefaultComponent);
    fixture.componentRef.setInput("consoleContext", context);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  const root = () => (fixture.nativeElement.shadowRoot || fixture.nativeElement) as ParentNode;
  const sendButtonFor = (field: Element) => field.closest("fieldset")!.querySelector<HTMLButtonElement>("button[type=submit]")!;

  it('disables Send Keystrokes while the console is disconnected', async () => {
    const textarea = root().querySelector<HTMLTextAreaElement>("#keyboardInputText")!;
    textarea.value = "whoami";
    textarea.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(sendButtonFor(textarea).disabled).toBeTrue();
  });

  it('disables Send to Remote Clipboard while the console is disconnected', async () => {
    const textarea = root().querySelector<HTMLTextAreaElement>("textarea.clipboard-text:not([readonly])")!;
    textarea.value = "some text";
    textarea.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(sendButtonFor(textarea).disabled).toBeTrue();
  });
});
