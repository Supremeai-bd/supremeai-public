import { X } from 'lucide-react';

type GraphBuilderActionsProps = {
  addLabel: string;
  cancelLabel: string;
  onClose: () => void;
};

export function GraphBuilderActions({ addLabel, cancelLabel, onClose }: GraphBuilderActionsProps) {
  return (
    <>
      <button
        type="submit"
        className="px-3 py-1 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
      >
        {addLabel}
      </button>
      <button
        type="button"
        onClick={onClose}
        className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
        aria-label={cancelLabel}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </>
  );
}
