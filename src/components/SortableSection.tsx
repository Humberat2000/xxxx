import React, { useRef } from 'react';
import { GripVertical } from 'lucide-react';

export type ConsoleSectionKey = 'step1' | 'aiVision' | 'step3';

interface SortableSectionProps {
  sectionId: ConsoleSectionKey;
  label: string;
  index: number;
  isSectionDragActive: boolean;
  isDragging: boolean;
  dropPosition: 'before' | 'after' | null;
  onDragStart: (id: ConsoleSectionKey, e: React.DragEvent) => void;
  onDragOver: (id: ConsoleSectionKey, rect: DOMRect, clientY: number, e: React.DragEvent) => void;
  onDrop: (id: ConsoleSectionKey, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onKeyboardMove: (id: ConsoleSectionKey, delta: -1 | 1) => void;
  children: (dragHandle: React.ReactNode) => React.ReactNode;
}

export const SortableSection: React.FC<SortableSectionProps> = ({
  sectionId,
  label,
  index,
  isSectionDragActive,
  isDragging,
  dropPosition,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onKeyboardMove,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  const handleDragStart = (e: React.DragEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', sectionId);
    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const offsetX = Math.min(36, Math.max(16, e.clientX - rect.left));
      const offsetY = Math.min(32, Math.max(16, e.clientY - rect.top));
      e.dataTransfer.setDragImage(containerRef.current, offsetX, offsetY);
    }
    onDragStart(sectionId, e);
  };

  const handleContainerDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isSectionDragActive) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!containerRef.current) return;
    onDragOver(sectionId, containerRef.current.getBoundingClientRect(), e.clientY, e);
  };

  const handleContainerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isSectionDragActive) return;
    e.preventDefault();
    onDrop(sectionId, e);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      onKeyboardMove(sectionId, -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onKeyboardMove(sectionId, 1);
    }
  };

  const dragHandle = (
    <button
      id={`drag-handle-${sectionId}`}
      type="button"
      draggable
      onDragStart={handleDragStart}
      onDragEnd={onDragEnd}
      onKeyDown={handleKeyDown}
      onClick={(e) => e.stopPropagation()}
      title={`拖动或按 ↑/↓ 调整「${label}」位置`}
      aria-label={`拖动调整「${label}」顺序，可使用上下方向键移动`}
      className="ui-btn-tactile w-6 h-7 -ml-1 rounded-md flex items-center justify-center text-stone-300 dark:text-stone-600 hover:text-stone-600 dark:hover:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96442]/40 cursor-grab active:cursor-grabbing shrink-0"
    >
      <GripVertical className="w-4 h-4" />
    </button>
  );

  return (
    <div
      ref={containerRef}
      data-sortable-section={sectionId}
      onDragOver={handleContainerDragOver}
      onDrop={handleContainerDrop}
      style={{ animationDelay: `${Math.min(index, 4) * 35}ms` }}
      className={`relative ui-enter focus-within:z-20 transition-all duration-200 ${
        isDragging ? 'opacity-45 scale-[0.99]' : ''
      }`}
    >
      {dropPosition === 'before' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-2.5 inset-x-2 h-1 rounded-full bg-[#C96442] dark:bg-[#D97757] shadow-[0_0_10px_rgba(201,100,66,0.45)] z-20"
        />
      )}

      {children(dragHandle)}

      {dropPosition === 'after' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-2.5 inset-x-2 h-1 rounded-full bg-[#C96442] dark:bg-[#D97757] shadow-[0_0_10px_rgba(201,100,66,0.45)] z-20"
        />
      )}
    </div>
  );
};
