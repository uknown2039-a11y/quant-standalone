import { useState } from 'react';
import { BookOpen } from 'lucide-react';

interface BookCoverProps {
  src: string;
  title: string;
  author?: string;
  coverType?: 'embedded' | 'preset';
  className?: string;
  showTitleOverlay?: boolean;
  compact?: boolean;
}

export function BookCover({
  src,
  title,
  author,
  coverType = 'preset',
  className = '',
  showTitleOverlay = true,
  compact = false,
}: BookCoverProps) {
  const [imgError, setImgError] = useState(false);
  const isPreset = coverType === 'preset' || src.includes('/src/assets/images/cover_editorial_');
  const isIvory = src.includes('cover_editorial_ivory');

  return (
    <div
      className={`relative overflow-hidden bg-[#18181B] select-none ${className}`}
    >
      {!imgError && src ? (
        <img
          src={src}
          alt={`Cover for ${title}`}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full bg-gradient-to-br from-[#232327] via-[#151518] to-[#0D0D0F] flex items-center justify-center">
          <BookOpen className="w-8 h-8 text-white/25" />
        </div>
      )}

      {showTitleOverlay && isPreset && !compact && (
        <div
          className={`absolute inset-0 flex flex-col justify-between p-3.5 ${
            isIvory
              ? 'bg-gradient-to-t from-[#F4F2EC]/95 via-[#F4F2EC]/25 to-transparent text-[#111113]'
              : 'bg-gradient-to-t from-black/88 via-black/30 to-black/15 text-white'
          }`}
        >
          <span
            className={`text-[10px] font-medium tracking-[0.14em] uppercase opacity-70 truncate ${
              isIvory ? 'text-[#111113]' : 'text-white'
            }`}
          >
            {author && author !== 'Unknown Author' ? author : 'QUANT Edition'}
          </span>
          <span className="font-serif text-sm font-semibold leading-snug line-clamp-3">
            {title}
          </span>
        </div>
      )}
    </div>
  );
}
