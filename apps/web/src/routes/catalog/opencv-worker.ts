import { findCover, loadOpenCv } from "./opencv.ts";

loadOpenCv()
  .then((cv) => {
    self.onmessage = ({ data }: MessageEvent<ImageData>) => {
      try {
        self.postMessage(findCover(cv, data));
      } catch {
        self.postMessage(null);
      }
    };
    self.postMessage("ready");
  })
  .catch(() => self.postMessage("failed"));
