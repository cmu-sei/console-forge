//  ===BEGIN LICENSE===
//  Copyright 2025 Carnegie Mellon University. All rights reserved.
//  Released under an MIT (SEI)-style license. See the LICENSE.md file for license information.
//  ===END LICENSE===

import { TestBed } from '@angular/core/testing';
import { ClipboardService } from './clipboard.service';
import { provideConsoleForge } from '../../config/provide-console-forge';

describe('ClipboardService', () => {
  let service: ClipboardService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideConsoleForge()]
    });
    service = TestBed.inject(ClipboardService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('reports a failed clipboard write instead of announcing it', async () => {
    spyOn(navigator.clipboard, "write").and.rejectWith(new DOMException("Document is not focused.", "NotAllowedError"));

    const copying: unknown = service.copyText("hello", false);

    await expectAsync(copying as Promise<void>).toBeRejectedWithError(/not focused/);
    expect(service.localClipboardContentWritten()).toBeUndefined();
  });

  it('announces a clipboard write only once it has succeeded', async () => {
    let finishWrite!: () => void;
    spyOn(navigator.clipboard, "write").and.returnValue(new Promise<void>(resolve => finishWrite = resolve));

    const copying = service.copyText("hello", false);
    expect(service.localClipboardContentWritten()).toBeUndefined();

    finishWrite();
    await copying;
    expect(service.localClipboardContentWritten()).toBeDefined();
  });

  it('rejects rather than throwing when the browser has no clipboard API', async () => {
    // navigator.clipboard is undefined on non-secure (plain http) origins
    spyOnProperty(navigator, "clipboard").and.returnValue(undefined as unknown as Clipboard);

    let copying: unknown;
    expect(() => copying = service.copyText("hello", true)).not.toThrow();
    await expectAsync(copying as Promise<void>).toBeRejected();
  });

  it('rejects rather than throwing when the browser has no ClipboardItem', async () => {
    const host = window as unknown as { ClipboardItem?: unknown };
    const original = host.ClipboardItem;
    host.ClipboardItem = undefined;

    try {
      let copying: unknown;
      expect(() => copying = service.copyBlob(new Blob(["x"], { type: "image/png" }))).not.toThrow();
      await expectAsync(copying as Promise<void>).toBeRejected();
    } finally {
      host.ClipboardItem = original;
    }
  });
});
