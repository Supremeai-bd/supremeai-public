import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { Annotation, Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { languages } from '@codemirror/language-data';
import { useThemeStore } from '../../stores/useThemeStore';
import { workspaceEditorTheme, type EditorScheme } from './workspaceEditorTheme';

export interface WorkspaceSourceEditorHandle {
  focus: () => void;
}

interface Props {
  value: string;
  language: string;
  placeholder: string;
  onChange: (value: string) => void;
  onSave: () => void;
  /** না দিলে app-এর resolved light/dark scheme অনুসরণ করে। */
  colorScheme?: EditorScheme;
}

// বাংলা মন্তব্য: বাইরের preview/file update-কে user edit হিসেবে ফেরত পাঠাব না।
const externalUpdate = Annotation.define<boolean>();
export const WorkspaceSourceEditor = forwardRef<WorkspaceSourceEditorHandle, Props>(
  function WorkspaceSourceEditor(props, ref) {
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);
    const latest = useRef(props);
    latest.current = props;
    const language = useRef(new Compartment());
    const hint = useRef(new Compartment());
    const themeSlot = useRef(new Compartment());
    const appScheme = useThemeStore((s) => s.resolvedScheme);
    const scheme: EditorScheme = props.colorScheme ?? (appScheme === 'dark' ? 'dark' : 'light');
    const initialScheme = useRef(scheme);

    useImperativeHandle(ref, () => ({ focus: () => view.current?.focus() }), []);

    useEffect(() => {
      if (!host.current) return;
      const editor = new EditorView({
        parent: host.current,
        state: EditorState.create({
          doc: latest.current.value,
          extensions: [
            basicSetup,
            themeSlot.current.of(workspaceEditorTheme(initialScheme.current)),
            EditorState.tabSize.of(2),
            EditorView.contentAttributes.of({ 'aria-label': 'Code editor' }),
            hint.current.of(placeholder(latest.current.placeholder)),
            language.current.of([]),
            // বাংলা মন্তব্য: পুরোনো Ctrl/Cmd+S preview চুক্তি ও Tab indentation অক্ষুণ্ণ।
            keymap.of([
              {
                key: 'Mod-s',
                run: () => {
                  latest.current.onSave();
                  return true;
                },
              },
              indentWithTab,
            ]),
            EditorView.updateListener.of((update) => {
              if (
                update.docChanged &&
                !update.transactions.some((t) => t.annotation(externalUpdate))
              ) {
                latest.current.onChange(update.state.doc.toString());
              }
            }),
          ],
        }),
      });
      view.current = editor;
      return () => {
        editor.destroy();
        view.current = null;
      };
    }, []);

    useEffect(() => {
      const editor = view.current;
      if (editor && editor.state.doc.toString() !== props.value) {
        editor.dispatch({
          changes: { from: 0, to: editor.state.doc.length, insert: props.value },
          annotations: externalUpdate.of(true),
        });
      }
    }, [props.value]);

    useEffect(() => {
      view.current?.dispatch({ effects: hint.current.reconfigure(placeholder(props.placeholder)) });
    }, [props.placeholder]);

    useEffect(() => {
      // বাংলা মন্তব্য: OS/app theme বদলালে editor remount ছাড়াই (undo history অক্ষত) palette বদল।
      view.current?.dispatch({
        effects: themeSlot.current.reconfigure(workspaceEditorTheme(scheme)),
      });
    }, [scheme]);

    useEffect(() => {
      const editor = view.current;
      let cancelled = false;
      // বাংলা মন্তব্য: শুধু সক্রিয় ভাষার parser ডাউনলোড; দ্রুত tab/language switch-এ পুরোনো ফল বাতিল।
      const description = languages.find(
        (item) =>
          item.name.toLowerCase() === props.language.toLowerCase() ||
          item.alias.some((alias) => alias.toLowerCase() === props.language.toLowerCase())
      );
      editor?.dispatch({ effects: language.current.reconfigure([]) });
      if (description) {
        void description
          .load()
          .then((support) => {
            if (!cancelled) editor?.dispatch({ effects: language.current.reconfigure(support) });
          })
          .catch((error: unknown) => {
            // বাংলা মন্তব্য: offline parser load ব্যর্থ হলেও plain-text edit/save কার্যকর থাকে।
            console.warn('Workspace syntax parser unavailable:', error);
          });
      }
      return () => {
        cancelled = true;
      };
    }, [props.language]);

    return (
      <div
        ref={host}
        data-editor-scheme={scheme}
        // বাংলা মন্তব্য: RTL UI-তেও source/gutter LTR; string/comment-এর নিজস্ব bidi text অক্ষত।
        dir="ltr"
        className="h-full min-h-0 flex-1 overflow-hidden"
      />
    );
  }
);
