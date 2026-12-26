import React from 'react';
import { SUIT_GLYPH, isRedSuit, rankLabel, type PlayingCardData } from './cards';

// বাংলা মন্তব্য: rounded playing-card face/back — Teen Patti ও Poker দুটোই ব্যবহার করে।
interface PlayingCardProps {
  card?: PlayingCardData;
  faceDown?: boolean;
  size?: 'sm' | 'md' | 'lg';
  highlighted?: boolean;
}

const SIZE_CLASSES = {
  sm: 'w-9 h-[3.25rem] text-[11px]',
  md: 'w-12 h-[4.25rem] text-sm',
  lg: 'w-16 h-[5.5rem] text-base',
} as const;

export const PlayingCard: React.FC<PlayingCardProps> = ({
  card,
  faceDown = false,
  size = 'md',
  highlighted = false,
}) => {
  const sizeClass = SIZE_CLASSES[size];
  if (faceDown || !card) {
    return (
      <div
        className={`${sizeClass} rounded-md border-2 ${
          highlighted ? 'border-amber-300' : 'border-white/70'
        } bg-gradient-to-br from-blue-700 via-blue-800 to-indigo-900 shadow-md flex items-center justify-center shrink-0`}
        aria-label="Face down card"
      >
        <div className="w-[70%] h-[78%] rounded-sm border border-white/35 bg-[repeating-linear-gradient(45deg,rgba(255,255,255,0.12)_0_4px,transparent_4px_8px)]" />
      </div>
    );
  }
  const red = isRedSuit(card.suit);
  const glyph = SUIT_GLYPH[card.suit];
  const label = rankLabel(card.rank);
  return (
    <div
      className={`${sizeClass} rounded-md border bg-white shadow-md relative shrink-0 select-none ${
        highlighted ? 'border-amber-400 ring-2 ring-amber-300/70' : 'border-slate-300'
      } ${red ? 'text-red-600' : 'text-slate-900'}`}
      aria-label={`${label} of ${card.suit}`}
    >
      <span className="absolute top-0.5 left-1 font-bold leading-none flex flex-col items-center">
        <span>{label}</span>
        <span className="text-[0.85em] leading-none">{glyph}</span>
      </span>
      <span className="absolute inset-0 flex items-center justify-center text-[1.7em] leading-none">
        {glyph}
      </span>
      <span className="absolute bottom-0.5 right-1 font-bold leading-none flex flex-col items-center rotate-180">
        <span>{label}</span>
        <span className="text-[0.85em] leading-none">{glyph}</span>
      </span>
    </div>
  );
};
