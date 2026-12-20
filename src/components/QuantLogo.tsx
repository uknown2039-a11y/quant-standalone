import { useState } from 'react';

interface QuantLogoProps {
  className?: string;
  heightClass?: string;
  variant?: 'black-on-red' | 'red-on-dark';
}

export function QuantLogo({
  className = '',
  heightClass = 'h-7',
  variant = 'black-on-red',
}: QuantLogoProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <span
        className={`inline-flex items-center font-bold italic tracking-tighter text-lg leading-none select-none whitespace-nowrap shrink-0 ${
          variant === 'red-on-dark' ? 'text-[#d60000]' : 'text-black'
        } ${className}`}
      >
        QUANT
      </span>
    );
  }

  const src =
    variant === 'red-on-dark'
      ? '/assets/quant-logo-red.png'
      : '/assets/aistudio/image_30237a81.png';

  return (
    <img
      src={src}
      alt="QUANT"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${heightClass} max-w-full w-auto object-contain select-none shrink-0 ${className}`}
    />
  );
}
