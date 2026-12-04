import React, { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { foldAll, foldedRanges, syntaxTree } from '@codemirror/language';
import { undo } from '@codemirror/commands';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceSourceEditor, type WorkspaceSourceEditorHandle } from './WorkspaceSourceEditor';
import { useThemeStore } from '../../stores/useThemeStore';

const defaults = {
  value: 'const answer = 42;',
  language: 'javascript',
  placeholder: 'Write code',
  onChange: vi.fn(),
  onSave: vi.fn(),
};
function editor() {
  return EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Code editor' }))!;
}
// বাংলা মন্তব্য: jsdom layout মাপে না; শুধু অনুপস্থিত Range geometry API পূরণ, editor আসলই থাকে।
beforeEach(() => {
  vi.spyOn(document, 'createRange').mockImplementation(() => {
    const range = new Range();
    range.getClientRects = () => [] as unknown as DOMRectList;
    range.getBoundingClientRect = () => new DOMRect();
    return range;
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('WorkspaceSourceEditor real CodeMirror integration', () => {
  it('renders code with its own line gutter and lazy syntax parser', async () => {
    const { container } = render(<WorkspaceSourceEditor {...defaults} />);
    expect(editor().state.doc.toString()).toBe(defaults.value);
    expect(container.querySelector('.cm-lineNumbers')).not.toBeNull();
    expect(container.querySelector('.cm-foldGutter')).not.toBeNull();
    await waitFor(() => expect(syntaxTree(editor().state).topNode.name).toBe('Script'));
  });

  it('publishes user changes and supports undo', () => {
    render(<WorkspaceSourceEditor {...defaults} />);
    act(() =>
      editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert: 'বাংলা' } })
    );
    expect(defaults.onChange).toHaveBeenLastCalledWith('বাংলা');
    act(() => {
      undo(editor());
    });
    expect(defaults.onChange).toHaveBeenLastCalledWith(defaults.value);
  });

  it('applies external file/preview updates without echoing them to autosave', () => {
    const { rerender } = render(<WorkspaceSourceEditor {...defaults} />);
    rerender(<WorkspaceSourceEditor {...defaults} value="new preview" />);
    expect(editor().state.doc.toString()).toBe('new preview');
    expect(defaults.onChange).not.toHaveBeenCalled();
  });

  it('preserves the selection on a controlled-value echo and uses fresh callbacks', () => {
    const { rerender } = render(<WorkspaceSourceEditor {...defaults} />);
    act(() => editor().dispatch({ selection: { anchor: 5 } }));
    const onChange = vi.fn();
    rerender(<WorkspaceSourceEditor {...defaults} onChange={onChange} />);
    expect(editor().state.selection.main.anchor).toBe(5);
    act(() => editor().dispatch({ changes: { from: 0, insert: 'x' } }));
    expect(onChange).toHaveBeenCalled();
    expect(defaults.onChange).not.toHaveBeenCalled();
  });

  it('preserves Ctrl+S preview and provides search/replace', () => {
    render(<WorkspaceSourceEditor {...defaults} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 's', ctrlKey: true });
    expect(defaults.onSave).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'f', ctrlKey: true });
    expect(screen.getByPlaceholderText('Find')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Replace')).toBeInTheDocument();
  });

  it('auto-closes brackets through the configured input handler', () => {
    render(<WorkspaceSourceEditor {...defaults} value="" />);
    let handled = false;
    act(() => {
      const view = editor();
      handled = view.state
        .facet(EditorView.inputHandler)
        .some((handler) =>
          handler(view, 0, 0, '(', () => view.state.update({ changes: { from: 0, insert: '(' } }))
        );
    });
    expect(handled).toBe(true);
    expect(editor().state.doc.toString()).toBe('()');
    expect(editor().state.selection.main.anchor).toBe(1);
  });

  it('folds parsed code blocks', async () => {
    render(<WorkspaceSourceEditor {...defaults} value={'function run() {\n  return 42;\n}'} />);
    await waitFor(() => expect(syntaxTree(editor().state).topNode.name).toBe('Script'));
    act(() => {
      foldAll(editor());
    });
    expect(foldedRanges(editor().state).size).toBe(1);
  });

  it('does not carry undo history into a different file', () => {
    const { rerender } = render(<WorkspaceSourceEditor {...defaults} key="first.ts" />);
    act(() => editor().dispatch({ changes: { from: 0, insert: 'edited ' } }));
    rerender(<WorkspaceSourceEditor {...defaults} key="second.ts" value="second file" />);
    let undone = true;
    act(() => {
      undone = undo(editor());
    });
    expect(undone).toBe(false);
    expect(editor().state.doc.toString()).toBe('second file');
  });

  it('clears syntax when switching to an unsupported language', async () => {
    const { rerender } = render(<WorkspaceSourceEditor {...defaults} />);
    await waitFor(() => expect(syntaxTree(editor().state).topNode.name).toBe('Script'));
    rerender(<WorkspaceSourceEditor {...defaults} language="text" />);
    expect(syntaxTree(editor().state).length).toBe(0);
  });

  it('focuses via the handle and destroys the view on unmount', () => {
    const ref = createRef<WorkspaceSourceEditorHandle>();
    const { unmount } = render(<WorkspaceSourceEditor {...defaults} ref={ref} />);
    act(() => ref.current?.focus());
    expect(editor().hasFocus).toBe(true);
    const destroy = vi.spyOn(editor(), 'destroy');
    unmount();
    expect(destroy).toHaveBeenCalledOnce();
  });
});

// বাংলা মন্তব্য (#512): editor আর hardcoded dark নয় — app scheme অনুসরণ, remount ছাড়া (undo/doc অক্ষত)।
describe('WorkspaceSourceEditor light/dark theme', () => {
  it('follows the app scheme live without recreating the editor', () => {
    useThemeStore.setState({ resolvedScheme: 'light' });
    const { container } = render(<WorkspaceSourceEditor {...defaults} />);
    const host = container.querySelector('[data-editor-scheme]')!;
    const before = editor();
    expect(host).toHaveAttribute('data-editor-scheme', 'light');

    act(() => useThemeStore.setState({ resolvedScheme: 'dark' }));
    expect(host).toHaveAttribute('data-editor-scheme', 'dark');
    expect(editor()).toBe(before);
    expect(before.state.facet(EditorView.darkTheme)).toBe(true);

    act(() => useThemeStore.setState({ resolvedScheme: 'light' }));
    expect(before.state.facet(EditorView.darkTheme)).toBe(false);
  });

  it('honours an explicit colorScheme override', () => {
    useThemeStore.setState({ resolvedScheme: 'light' });
    render(<WorkspaceSourceEditor {...defaults} colorScheme="dark" />);
    expect(editor().state.facet(EditorView.darkTheme)).toBe(true);
  });
});
