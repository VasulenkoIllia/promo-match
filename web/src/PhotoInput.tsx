import {
  type ChangeEvent, type DragEvent, type PointerEvent, useEffect, useEffectEvent, useLayoutEffect, useRef, useState,
} from "react";
import { cropRect, fullRect, MIN_CROP_SIDE_PX, outputSize, type Point, type Rect } from "./image";
import { addPhotos, MAX_PHOTOS, NO_PHOTOS, type PhotoChoice, removePhoto, selectedPhoto, withCrop } from "./photos";
import { PhotoStrip } from "./PhotoStrip";
import { text } from "./text";
import "./photo.css";

// A photo as chosen, before its crop is applied (image.ts, encodeJpeg): its object URL is revoked when it is removed
export interface Photo {
  url: string;
  image: HTMLImageElement;
  width: number;
  height: number;
  crop: Rect | null;
}

// A phone photo is a few MB; a larger file is more likely a mistake than a reference
const MAX_SOURCE_MB = 40;
const BYTES_IN_MB = 1024 * 1024;
// The file picker's accept applies to the picker only: a drop or a paste is checked here
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

class PhotoError extends Error {
  override name = "PhotoError";
}

// The browser decodes the file and the canvas re-encodes it as a JPEG (image.ts); a file of no type (some drops) is
// tried, and one the browser cannot show, or shows without a size (an SVG), is refused
async function loadPhoto(file: File): Promise<Photo> {
  if (file.type && !ACCEPTED_TYPES.includes(file.type)) throw new PhotoError(text.photo.notImage);
  if (file.size > MAX_SOURCE_MB * BYTES_IN_MB) throw new PhotoError(text.photo.tooLarge(MAX_SOURCE_MB));
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new PhotoError(text.photo.unreadable);
  }
  if (!image.naturalWidth || !image.naturalHeight) {
    URL.revokeObjectURL(url);
    throw new PhotoError(text.photo.unreadable);
  }
  return { url, image, width: image.naturalWidth, height: image.naturalHeight, crop: null };
}

// Whether a paste goes into a field: text copied from a sheet or a page often carries an image of itself too
function isTextPaste(event: ClipboardEvent): boolean {
  const target = event.target;
  const isField = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
    || (target instanceof HTMLElement && target.isContentEditable);
  return isField && Boolean(event.clipboardData?.types.includes("text/plain"));
}

function percent(value: number, total: number): string {
  return `${(value / total) * 100}%`;
}

interface CropAreaProps {
  photo: Photo;
  onCrop: (crop: Rect | null) => void;
}

interface Drag {
  from: Point;
  to: Point;
  // The photo's pixels per MIN_CROP_SIDE_PX on screen, as it is shown
  minSidePx: number;
}

// A frame drawn by dragging over the photo; a click without a drag clears it
function CropArea({ photo, onCrop }: CropAreaProps) {
  const [drag, setDrag] = useState<Drag | null>(null);

  const pointOf = (event: PointerEvent<HTMLDivElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * photo.width,
      y: ((event.clientY - box.top) / box.height) * photo.height,
    };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    const minSidePx = (MIN_CROP_SIDE_PX * photo.width) / event.currentTarget.getBoundingClientRect().width;
    setDrag({ from: point, to: point, minSidePx });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag) setDrag({ ...drag, to: pointOf(event) });
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    onCrop(cropRect(drag.from, pointOf(event), photo, drag.minSidePx));
    setDrag(null);
  };

  const frame = drag ? cropRect(drag.from, drag.to, photo, drag.minSidePx) : photo.crop;
  return (
    <div className="crop">
      <img src={photo.url} alt={text.photo.cropLabel} draggable={false} />
      <div
        className="crop-surface"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        {frame && (
          <div
            className="crop-frame"
            style={{
              left: percent(frame.x, photo.width), top: percent(frame.y, photo.height),
              width: percent(frame.width, photo.width), height: percent(frame.height, photo.height),
            }}
          />
        )}
      </div>
    </div>
  );
}

// What went wrong in adding photos: the first file that did not load, and the limit when some did not fit
function addError(failed: PromiseRejectedResult | undefined, isOverLimit: boolean): string | null {
  const messages: string[] = [];
  if (failed) messages.push(failed.reason instanceof PhotoError ? failed.reason.message : text.photo.unreadable);
  if (isOverLimit) messages.push(text.photo.tooMany(MAX_PHOTOS));
  return messages.length ? messages.join(" ") : null;
}

interface PhotoInputProps {
  value: PhotoChoice;
  onChange: (value: PhotoChoice) => void;
}

export function PhotoInput({ value, onChange }: PhotoInputProps) {
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // The photos as last changed here: loads finish one after another, before the page draws each change
  const latest = useRef(value);
  // Photos still loading when all are removed are let go rather than added after it
  const clearCount = useRef(0);

  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);

  const commit = (next: PhotoChoice) => {
    latest.current = next;
    onChange(next);
  };

  // Every file loads and is added, past the limit none: a file chosen while another loads adds to it
  const add = async (files: File[]) => {
    if (!files.length) return;
    const clear = clearCount.current;
    const room = MAX_PHOTOS - latest.current.photos.length;
    if (room <= 0) {
      setError(text.photo.tooMany(MAX_PHOTOS));
      return;
    }
    setError(null);
    const loads = await Promise.allSettled(files.slice(0, room).map(loadPhoto));
    const loaded = loads.flatMap((load) => (load.status === "fulfilled" ? [load.value] : []));
    if (clear !== clearCount.current) {
      for (const photo of loaded) URL.revokeObjectURL(photo.url);
      return;
    }
    const { rejected, ...next } = addPhotos(latest.current, loaded);
    for (const photo of rejected) URL.revokeObjectURL(photo.url);
    if (rejected.length < loaded.length) commit(next);
    const failures = loads.filter((load): load is PromiseRejectedResult => load.status === "rejected");
    for (const { reason } of failures) {
      if (!(reason instanceof PhotoError)) console.error(reason);
    }
    setError(addError(failures[0], files.length > room || rejected.length > 0));
  };

  const remove = (url: string) => {
    URL.revokeObjectURL(url);
    setError(null);
    commit(removePhoto(latest.current, url));
  };

  const removeAll = () => {
    clearCount.current += 1;
    for (const photo of latest.current.photos) URL.revokeObjectURL(photo.url);
    setError(null);
    commit(NO_PHOTOS);
  };

  // A screenshot pasted anywhere on the page; pasted text goes where the cursor is, as usual
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    if (isTextPaste(event)) return;
    const files = [...event.clipboardData?.files ?? []].filter((each) => each.type.startsWith("image/"));
    if (!files.length) return;
    event.preventDefault();
    void add(files);
  });

  useEffect(() => {
    const listener = (event: ClipboardEvent) => onPaste(event);
    // A file dropped past the drop area would make the browser open it in place of the page
    const ignoreDrop = (event: globalThis.DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("paste", listener);
    window.addEventListener("dragover", ignoreDrop);
    window.addEventListener("drop", ignoreDrop);
    return () => {
      window.removeEventListener("paste", listener);
      window.removeEventListener("dragover", ignoreDrop);
      window.removeEventListener("drop", ignoreDrop);
    };
  }, []);

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...event.target.files ?? []];
    // The same file chosen again fires change again
    event.target.value = "";
    void add(files);
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    void add([...event.dataTransfer.files]);
  };

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setIsDragOver(true);
  };

  const selected = selectedPhoto(value);
  const count = value.photos.length;
  const size = selected ? outputSize(selected.crop ?? fullRect(selected)) : null;
  return (
    <section
      className={isDragOver ? "panel-block drop-target is-over" : "panel-block drop-target"}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        // Leaving for a child of the area is not leaving it
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setIsDragOver(false);
      }}
      onDrop={onDrop}
    >
      <h2>{text.photo.heading}</h2>
      {selected ? (
        <>
          <CropArea
            key={selected.url}
            photo={selected}
            onCrop={(crop) => commit(withCrop(latest.current, selected.url, crop))}
          />
          <PhotoStrip
            photos={value.photos}
            selectedUrl={selected.url}
            onSelect={(url) => commit({ ...latest.current, selectedUrl: url })}
            onRemove={remove}
          />
          <p className="hint">{text.photo.cropHint}</p>
          {size && <p className="hint">{text.photo.output(size.width, size.height)}</p>}
        </>
      ) : (
        <p className="hint">{text.photo.drop}</p>
      )}
      <p className="hint">{text.photo.several(MAX_PHOTOS)}</p>
      <div className="row">
        <button type="button" disabled={count >= MAX_PHOTOS} onClick={() => fileInput.current?.click()}>
          {count ? text.photo.add : text.photo.choose}
        </button>
        {selected?.crop && (
          <button type="button" onClick={() => commit(withCrop(latest.current, selected.url, null))}>
            {text.photo.wholePhoto}
          </button>
        )}
        {count > 0 && (
          <button type="button" onClick={removeAll}>{count > 1 ? text.photo.removeAll : text.photo.remove}</button>
        )}
      </div>
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={onFileChange} />
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
  );
}
