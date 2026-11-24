import type { Photo } from "./PhotoInput";
import { text } from "./text";

interface PhotoStripProps {
  photos: Photo[];
  selectedUrl: string;
  onSelect: (url: string) => void;
  onRemove: (url: string) => void;
}

// The photos of the search under the crop area: a click shows one there for cropping
export function PhotoStrip({ photos, selectedUrl, onSelect, onRemove }: PhotoStripProps) {
  return (
    <ul className="photo-strip">
      {photos.map((photo, index) => {
        const isSelected = photo.url === selectedUrl;
        return (
          <li key={photo.url} className="photo-strip-item">
            <button
              type="button"
              className={isSelected ? "photo-thumb is-active" : "photo-thumb"}
              aria-label={text.photo.show(index + 1)}
              aria-pressed={isSelected}
              onClick={() => onSelect(photo.url)}
            >
              <img src={photo.url} alt="" draggable={false} />
            </button>
            <button
              type="button"
              className="photo-strip-remove"
              aria-label={text.photo.removeOne(index + 1)}
              onClick={() => onRemove(photo.url)}
            >
              ×
            </button>
          </li>
        );
      })}
    </ul>
  );
}
