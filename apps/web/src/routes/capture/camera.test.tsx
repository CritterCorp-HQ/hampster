// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Camera } from "./camera.tsx";

vi.setConfig({ testTimeout: 20_000 });

// What the detector "sees" in each analysed frame.
let frames: (string | null)[] = [];
vi.mock("./detector.ts", () => ({
  createDetector: async () => ({
    detect: async () => (frames.length > 1 ? frames.shift() : frames[0]) ?? null,
  }),
}));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }),
});
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Object.defineProperty(HTMLMediaElement.prototype, "readyState", { get: () => 4 });
HTMLMediaElement.prototype.play = async () => {};

const setMediaDevices = (value: Partial<MediaDevices> | undefined) =>
  Object.defineProperty(navigator, "mediaDevices", { value, configurable: true });

const renderCamera = (onCode: (code: string) => void) =>
  render(
    <MantineProvider>
      <Camera onCode={onCode} frameColor="red" />
    </MantineProvider>,
  );

beforeEach(() => {
  frames = [];
});
afterEach(() => {
  cleanup();
  setMediaDevices(undefined);
});

describe("Camera", () => {
  it("says so when the browser has no camera API", async () => {
    setMediaDevices(undefined);
    renderCamera(() => {});
    expect(await screen.findByText(/keine Kamera verfügbar/i)).toBeTruthy();
  });

  it("says so when the permission is denied", async () => {
    setMediaDevices({
      getUserMedia: async () => {
        throw new DOMException("no", "NotAllowedError");
      },
    });
    renderCamera(() => {});
    expect(await screen.findByText(/Zugriff auf die Kamera ist nicht erlaubt/i)).toBeTruthy();
  });

  it("hands a held-up code over once and releases the camera on unmount", async () => {
    const stop = vi.fn();
    setMediaDevices({
      getUserMedia: async () => ({ getTracks: () => [{ stop }] }) as unknown as MediaStream,
      enumerateDevices: async () => [],
    });
    frames = ["9783608939811"]; // stays in view for every frame
    const onCode = vi.fn();
    const view = renderCamera(onCode);
    await waitFor(() => expect(onCode).toHaveBeenCalledWith("9783608939811"), { timeout: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(onCode).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(stop).toHaveBeenCalled();
  });
});
