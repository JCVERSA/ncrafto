import React, { useEffect, useState } from 'react';

export type BedrockAvatarStyle = 'face' | 'head' | 'bust' | 'full';

export interface BedrockAvatarProps {
  name: string;
  avatarKey?: string | null;
  backendConnected?: boolean;
  style?: BedrockAvatarStyle;
  sizeClass?: string;
  pixelSize?: number;
  roundedClass?: string;
  fallbackClassName?: string;
  badge?: React.ReactNode;
}

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return '??';
  if (clean === 'Identité indisponible') return '??';
  const parts = clean.split(/[\s_]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export const BedrockAvatar: React.FC<BedrockAvatarProps> = ({
  name,
  avatarKey,
  backendConnected = false,
  style = 'face',
  sizeClass = 'h-9 w-9',
  pixelSize = 64,
  roundedClass = 'rounded-lg',
  fallbackClassName = 'bg-slate-800 border border-slate-700 text-slate-200',
  badge,
}) => {
  const cleanKey = avatarKey?.trim() ?? '';
  const shouldAttemptImage = Boolean(backendConnected && cleanKey);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [cleanKey, style, pixelSize, backendConnected]);

  const src = shouldAttemptImage
    ? `/api/server/players/${encodeURIComponent(cleanKey)}/avatar?style=${style}&size=${pixelSize}`
    : null;

  return (
    <div className={`relative shrink-0 ${sizeClass}`}>
      <div
        className={`h-full w-full ${roundedClass} overflow-hidden flex items-center justify-center text-xs font-bold select-none ${fallbackClassName}`}
      >
        <span>{getInitials(name)}</span>
        {src && !imageFailed && (
          <img
            src={src}
            alt={name}
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
      </div>
      {badge}
    </div>
  );
};
