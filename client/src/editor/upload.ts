import { base } from "../lib/dom";
import { makeThumb, needsThumb, type Thumb, uploadThumb } from "../lib/thumbs";

export interface Uploaded {
  uid: string;
  filename: string;
  type: string;
  kind: "image" | "video" | "audio" | "file";
  size: number;
  url: string;
  thumb: string;
  motionGroup: string | null;
}

export interface LivePart {
  role: "still" | "video";
  group: string;
}

/** memos' pairAppleLivePhotoFiles: the one picture and one video sharing a name are a Live Photo. */
export function pairLivePhotos(files: File[]): Map<File, LivePart> {
  const stem = (f: File) => (f.name.includes(".") ? f.name.slice(0, f.name.lastIndexOf(".")) : f.name).toLowerCase();
  const out = new Map<File, LivePart>();
  for (const name of new Set(files.map(stem))) {
    const same = files.filter((f) => stem(f) === name);
    const stills = same.filter((f) => f.type.startsWith("image/"));
    const videos = same.filter((f) => f.type.startsWith("video/"));
    if (stills.length !== 1 || videos.length !== 1) continue;
    const group = `${name}-${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    out.set(stills[0], { role: "still", group });
    out.set(videos[0], { role: "video", group });
  }
  return out;
}

interface VideoInfo {
  thumb?: Thumb;
  width?: number;
  height?: number;
  duration?: number;
}

/** A frame from early in a video, for its poster, with the size and length memos saves. */
function videoThumb(file: Blob): Promise<VideoInfo> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (thumb?: Thumb) => {
      URL.revokeObjectURL(url);
      resolve({
        thumb,
        width: video.videoWidth || undefined,
        height: video.videoHeight || undefined,
        duration: Number.isFinite(video.duration) && video.duration >= 0 ? video.duration : undefined,
      });
    };
    video.muted = true;
    video.preload = "metadata";
    video.src = url;
    video.addEventListener("loadeddata", () => (video.currentTime = Math.min(1, video.duration / 2 || 0)));
    video.addEventListener("seeked", async () => {
      try {
        const frame = await makeThumb(await new Promise<Blob>((r, j) => {
          const c = document.createElement("canvas");
          c.width = video.videoWidth;
          c.height = video.videoHeight;
          c.getContext("2d")!.drawImage(video, 0, 0);
          c.toBlob((b) => (b ? r(b) : j()), "image/png");
        }));
        done(frame);
      } catch {
        done();
      }
    });
    video.addEventListener("error", () => done());
    setTimeout(() => done(), 8000);
  });
}

export async function uploadFile(file: File | Blob, name = (file as File).name || "file", live?: LivePart): Promise<Uploaded> {
  const type = file.type || "application/octet-stream";
  let thumb: Thumb | undefined;
  const params = new URLSearchParams({ name, type });
  if (live) {
    params.set("motion", live.role);
    params.set("group", live.group);
  }
  const saveMedia = document.cookie.split("; ").includes("media=1");
  let media: object | undefined;
  if (type.startsWith("image/") && type !== "image/svg+xml") {
    try {
      thumb = await makeThumb(file);
      params.set("w", String(thumb.width));
      params.set("h", String(thumb.height));
    } catch {
      thumb = undefined;
    }
    if (saveMedia) {
      const photo = await (await import("./media")).photoMetadata(file);
      media = photo ? { photo } : {};
    }
  } else if (type.startsWith("video/")) {
    const v = await videoThumb(file);
    thumb = v.thumb;
    if (v.width && v.height) {
      params.set("w", String(v.width));
      params.set("h", String(v.height));
    }
    if (saveMedia) media = v.duration === undefined ? {} : { video: { durationSeconds: v.duration } };
  }
  if (media) params.set("media", JSON.stringify(media));
  const res = await fetch(`${base}/attachments?${params}`, { method: "POST", body: file });
  if (!res.ok) throw new Error((await res.text()) || res.statusText);
  const a: Uploaded = await res.json();
  if (thumb?.blob && needsThumb(file)) a.thumb = (await uploadThumb(a.uid, thumb)) ?? a.thumb;
  return a;
}
