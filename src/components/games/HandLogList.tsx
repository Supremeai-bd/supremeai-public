import React from 'react';

// বাংলা মন্তব্য: card table-এর সর্বশেষ hand log (উল্টো ক্রমে) — Teen Patti/Poker shared।
export const HandLogList: React.FC<{
  log: string[];
  handNumber: number;
  textClassName: string;
}> = ({ log, handNumber, textClassName }) => (
  <div className="mt-4 space-y-1">
    {[...log]
      .slice(-5)
      .reverse()
      .map((line, i) => (
        <div key={`${handNumber}-${log.length - i}`} className={`text-[11px] ${textClassName}`}>
          {line}
        </div>
      ))}
  </div>
);
