import { useEffect } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Heart, X } from "lucide-react";
import { ImagePreview } from "./ImagePreview";
import { mediaLibraryFileUrl } from "../lib/api";

export interface QuickLookItem {
  id: string;
  name: string;
  subtitle?: string;
  favorite?: boolean;
  /** Asset cover image ID (resolved via ImagePreview) */
  assetImageId?: string | null;
  /** Direct media URL (image / video / audio) */
  mediaUrl?: string | null;
  mediaKind?: "image" | "video" | "audio" | "model";
  tags?: string[];
}

interface QuickLookModalProps {
  items: QuickLookItem[];
  index: number;
  onIndexChange: (nextIndex: number) => void;
  onClose: () => void;
  onOpenDetail?: (id: string) => void;
  onToggleFavorite?: (id: string) => void;
}

export function QuickLookModal({
  items,
  index,
  onIndexChange,
  onClose,
  onOpenDetail,
  onToggleFavorite,
}: QuickLookModalProps) {
  const current = items[index];

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowLeft" && index > 0) {
        event.preventDefault();
        onIndexChange(index - 1);
      } else if (event.key === "ArrowRight" && index < items.length - 1) {
        event.preventDefault();
        onIndexChange(index + 1);
      } else if (event.key === "Enter" && current && onOpenDetail) {
        event.preventDefault();
        onClose();
        onOpenDetail(current.id);
      } else if ((event.key === "f" || event.key === "F") && current && onToggleFavorite) {
        event.preventDefault();
        onToggleFavorite(current.id);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [index, items.length, current, onClose, onIndexChange, onOpenDetail, onToggleFavorite]);

  if (!current) return null;

  return (
    <div
      className="studio-quicklook-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`快速预览：${current.name}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="studio-quicklook-card">
        <header className="studio-quicklook-header">
          <div className="studio-quicklook-title">
            <strong>{current.name}</strong>
            <span>
              {index + 1} / {items.length}
              {current.subtitle ? ` · ${current.subtitle}` : ""}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {onToggleFavorite && (
              <button
                type="button"
                className={`icon-button ${current.favorite ? "favorite-active" : ""}`}
                title="收藏 / 取消收藏 (F)"
                onClick={() => onToggleFavorite(current.id)}
              >
                <Heart size={16} fill={current.favorite ? "currentColor" : "none"} />
              </button>
            )}
            {onOpenDetail && (
              <button
                type="button"
                className="secondary-button"
                title="打开完整详情 (Enter)"
                onClick={() => {
                  onClose();
                  onOpenDetail(current.id);
                }}
              >
                <ExternalLink size={14} />
                详情
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label="关闭快速预览"
              title="关闭 (Space / Esc)"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="studio-quicklook-stage">
          {items.length > 1 && (
            <button
              type="button"
              className="studio-quicklook-nav prev"
              disabled={index <= 0}
              aria-label="上一项"
              onClick={() => onIndexChange(index - 1)}
            >
              <ChevronLeft size={22} />
            </button>
          )}

          {current.mediaKind === "video" && current.mediaUrl ? (
            <video src={current.mediaUrl} controls autoPlay muted loop />
          ) : current.mediaKind === "audio" && current.mediaUrl ? (
            <div style={{ display: "grid", gap: 14, placeItems: "center", padding: 24 }}>
              <strong style={{ fontSize: 15 }}>{current.name}</strong>
              <audio src={current.mediaUrl} controls autoPlay />
            </div>
          ) : current.mediaUrl ? (
            <img src={current.mediaUrl} alt={current.name} />
          ) : current.assetImageId ? (
            <ImagePreview imageId={current.assetImageId} alt={current.name} thumbnail={false} />
          ) : (
            <div style={{ textAlign: "center", color: "var(--muted)", padding: 24 }}>
              <p style={{ margin: 0, fontSize: 14 }}>{current.name}</p>
              <small>暂无可速览的大图预览，按 Enter 打开完整详情</small>
            </div>
          )}

          {items.length > 1 && (
            <button
              type="button"
              className="studio-quicklook-nav next"
              disabled={index >= items.length - 1}
              aria-label="下一项"
              onClick={() => onIndexChange(index + 1)}
            >
              <ChevronRight size={22} />
            </button>
          )}
        </div>

        <footer className="studio-quicklook-footer">
          <div style={{ display: "flex", gap: 6, overflow: "hidden" }}>
            {(current.tags ?? []).slice(0, 6).map((tag) => (
              <span key={tag} style={{ color: "var(--accent-bright)", fontSize: 11 }}>
                #{tag}
              </span>
            ))}
          </div>
          <span>← / → 切换 · F 收藏 · Enter 详情 · Space / Esc 关闭</span>
        </footer>
      </section>
    </div>
  );
}

export function mediaEntryToQuickLook(entry: {
  id: string;
  name: string;
  kind: "image" | "video" | "audio" | "model";
  format: string;
  favorite: boolean;
  primaryFileId: string;
  thumbnailFileId: string | null;
  tags: string[];
}): QuickLookItem {
  const url =
    entry.kind === "model"
      ? entry.thumbnailFileId
        ? mediaLibraryFileUrl(entry.thumbnailFileId)
        : null
      : mediaLibraryFileUrl(entry.primaryFileId);
  return {
    id: entry.id,
    name: entry.name,
    subtitle: entry.format.toUpperCase(),
    favorite: entry.favorite,
    mediaUrl: url,
    mediaKind: entry.kind,
    tags: entry.tags,
  };
}
